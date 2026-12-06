//! Windows: the dev directory's ACL, the token file, and the named pipe.
//!
//! The security model is the Unix one with Windows primitives; see the
//! module header of `transport.rs` for the three checks. Every Win32 handle
//! and every `LocalAlloc`'d buffer is owned by a guard that frees it once.

use std::ffi::c_void;
use std::io;
use std::os::windows::io::AsRawHandle;
use std::time::Duration;

use tokio::net::windows::named_pipe::{ClientOptions, NamedPipeClient, NamedPipeServer, PipeMode, ServerOptions};
use windows_sys::Win32::Foundation::{CloseHandle, LocalFree, HANDLE};
use windows_sys::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, GetNamedSecurityInfoW, SetNamedSecurityInfoW,
    SDDL_REVISION_1, SE_FILE_OBJECT,
};
use windows_sys::Win32::Security::{
    CheckTokenMembership, CreateWellKnownSid, EqualSid, GetLengthSid, GetSecurityDescriptorDacl, GetSidSubAuthority, GetSidSubAuthorityCount,
    GetTokenInformation, IsValidSid, TokenIntegrityLevel, TokenUser, WinBuiltinAdministratorsSid, ACL, DACL_SECURITY_INFORMATION,
    OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID, SECURITY_ATTRIBUTES, SECURITY_MAX_SID_SIZE,
    TOKEN_MANDATORY_LABEL, TOKEN_QUERY, TOKEN_USER,
};
use windows_sys::Win32::System::Pipes::{GetNamedPipeClientProcessId, GetNamedPipeServerProcessId};
use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION};

use super::{classify_pipe_open, dir_sddl, pipe_sddl, Accepted, DevPaths, PipeOpenFailure, TransportError};

/// How long the bridge keeps retrying a busy pipe.
const BUSY_RETRY: Duration = Duration::from_millis(50);
const BUSY_TRIES: u32 = 40;

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

fn wide_os(s: &std::ffi::OsStr) -> Vec<u16> {
    use std::os::windows::ffi::OsStrExt;
    s.encode_wide().chain(std::iter::once(0)).collect()
}

/// A `HANDLE` closed on drop.
struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: a handle this guard owns, closed exactly once.
            unsafe { CloseHandle(self.0) };
        }
    }
}

/// A `LocalAlloc`'d buffer (security descriptors, SID strings) freed on drop.
struct Local(*mut c_void);

impl Drop for Local {
    fn drop(&mut self) {
        if !self.0.is_null() {
            // SAFETY: allocated by the Win32 call that filled it, freed once.
            unsafe { LocalFree(self.0) };
        }
    }
}

/// A user SID, copied out of the token buffer that held it.
#[derive(Clone)]
pub(super) struct Sid(Vec<u8>);

impl Sid {
    fn as_psid(&self) -> PSID {
        self.0.as_ptr().cast_mut().cast()
    }

    fn equals(&self, other: &Self) -> bool {
        // SAFETY: both buffers hold valid SIDs (checked by `IsValidSid` when
        // they were copied) and outlive the call.
        unsafe { EqualSid(self.as_psid(), other.as_psid()) != 0 }
    }

    /// `S-1-5-21-…`, for SDDL.
    fn to_string_sid(&self) -> io::Result<String> {
        let mut out: *mut u16 = std::ptr::null_mut();
        // SAFETY: a valid SID in; `out` receives a LocalAlloc'd string that
        // the guard frees.
        if unsafe { ConvertSidToStringSidW(self.as_psid(), &raw mut out) } == 0 {
            return Err(io::Error::last_os_error());
        }
        let _guard = Local(out.cast());
        let mut len = 0usize;
        // SAFETY: a NUL-terminated UTF-16 string from the call above; reading
        // stops at the NUL.
        while unsafe { *out.add(len) } != 0 {
            len += 1;
        }
        // SAFETY: `len` u16s are readable (counted above).
        let s = unsafe { std::slice::from_raw_parts(out, len) };
        Ok(String::from_utf16_lossy(s))
    }

    /// Copy the SID `p` points to.
    ///
    /// # Safety
    ///
    /// `p` must be null or point to memory holding a SID for the duration of
    /// the call.
    unsafe fn copy_from(p: PSID) -> io::Result<Self> {
        if p.is_null() || IsValidSid(p) == 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "not a valid SID"));
        }
        let len = GetLengthSid(p) as usize;
        Ok(Self(std::slice::from_raw_parts(p.cast::<u8>(), len).to_vec()))
    }
}

/// The user SID of a token.
fn token_user(token: &OwnedHandle) -> io::Result<Sid> {
    let mut needed = 0u32;
    // SAFETY: a size query (null buffer, length 0); fails with
    // ERROR_INSUFFICIENT_BUFFER and sets `needed`.
    unsafe { GetTokenInformation(token.0, TokenUser, std::ptr::null_mut(), 0, &raw mut needed) };
    if needed == 0 {
        return Err(io::Error::last_os_error());
    }
    // u64 elements: TOKEN_USER holds a pointer, so the buffer must be
    // pointer-aligned.
    let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
    // SAFETY: `buf` is at least `needed` bytes and aligned for TOKEN_USER.
    if unsafe { GetTokenInformation(token.0, TokenUser, buf.as_mut_ptr().cast(), needed, &raw mut needed) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: filled by the call above with a TOKEN_USER whose SID points into
    // `buf`, which is alive for the copy.
    unsafe {
        let tu = &*buf.as_ptr().cast::<TOKEN_USER>();
        Sid::copy_from(tu.User.Sid)
    }
}

/// The user SID this process runs as.
pub(super) fn current_user() -> io::Result<Sid> {
    let mut token: HANDLE = std::ptr::null_mut();
    // SAFETY: the pseudo-handle of the current process needs no closing; the
    // token handle goes into a guard.
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &raw mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    token_user(&OwnedHandle(token))
}

/// `BUILTIN\Administrators` (S-1-5-32-544).
fn administrators_sid() -> io::Result<Sid> {
    let mut buf = vec![0u8; SECURITY_MAX_SID_SIZE as usize];
    let mut len = SECURITY_MAX_SID_SIZE;
    // SAFETY: a well-known SID type, no domain SID, and a buffer of the
    // documented maximum SID size whose length is passed in `len`.
    if unsafe { CreateWellKnownSid(WinBuiltinAdministratorsSid, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &raw mut len) } == 0 {
        return Err(io::Error::last_os_error());
    }
    buf.truncate(len as usize);
    Ok(Sid(buf))
}

/// Is `BUILTIN\Administrators` an enabled group of this process's token? True
/// only for an elevated administrator: in a filtered (non-elevated) token the
/// group is deny-only, which `CheckTokenMembership` reports as not a member.
fn runs_as_enabled_administrator() -> io::Result<bool> {
    let admins = administrators_sid()?;
    let mut member = 0;
    // SAFETY: a null token means the calling thread's effective token; the SID
    // buffer is valid and outlives the call.
    if unsafe { CheckTokenMembership(std::ptr::null_mut(), admins.as_psid(), &raw mut member) } == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(member != 0)
}

/// May a directory owned by the SID described by these facts be used? Our own
/// user, always. `BUILTIN\Administrators` only when this very call created the
/// directory (Windows gives an elevated administrator's new objects that owner
/// instead of the user) and this process holds the group enabled. A directory
/// that already existed and is owned by the group is never accepted: its owner
/// could be a system folder that `ASTRAL_DEV_DIR` was pointed at, and its
/// DACL is about to be replaced. Any other owner is refused.
// A pure truth table over four independent facts; named bools read clearer
// here than a one-use struct.
#[allow(clippy::fn_params_excessive_bools)]
fn owner_rule(owner_is_me: bool, owner_is_administrators: bool, created_here: bool, elevated: bool) -> bool {
    owner_is_me || (owner_is_administrators && created_here && elevated)
}

fn owner_is_trusted(owner: &Sid, me: &Sid, created_here: bool) -> io::Result<bool> {
    if owner.equals(me) {
        return Ok(true);
    }
    // Only a directory created here can qualify: skip the token queries otherwise.
    if !created_here {
        return Ok(false);
    }
    Ok(owner_rule(false, owner.equals(&administrators_sid()?), created_here, runs_as_enabled_administrator()?))
}

/// The owner SID of the file-system object at `path`.
fn owner_of(path: &std::path::Path) -> io::Result<Sid> {
    let name = wide_os(path.as_os_str());
    let mut owner: PSID = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    // SAFETY: a NUL-terminated path; `owner` points into `sd`, which the guard
    // frees after the copy.
    let rc = unsafe {
        GetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            OWNER_SECURITY_INFORMATION,
            &raw mut owner,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            &raw mut sd,
        )
    };
    if rc != 0 {
        return Err(io::Error::from_raw_os_error(rc.cast_signed()));
    }
    let _sd = Local(sd);
    // SAFETY: `owner` points into the live descriptor `_sd`.
    unsafe { Sid::copy_from(owner) }
}

/// The mandatory integrity RID of a token (`SECURITY_MANDATORY_*_RID`: 0x1000
/// low, 0x2000 medium, 0x3000 high, 0x4000 system).
fn token_integrity_rid(token: &OwnedHandle) -> io::Result<u32> {
    let mut needed = 0u32;
    // SAFETY: a size query (null buffer, length 0); fails with
    // ERROR_INSUFFICIENT_BUFFER and sets `needed`.
    unsafe { GetTokenInformation(token.0, TokenIntegrityLevel, std::ptr::null_mut(), 0, &raw mut needed) };
    if needed == 0 {
        return Err(io::Error::last_os_error());
    }
    // u64 elements: TOKEN_MANDATORY_LABEL holds a pointer (pointer-aligned buffer).
    let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
    // SAFETY: `buf` is at least `needed` bytes and aligned for the struct.
    if unsafe { GetTokenInformation(token.0, TokenIntegrityLevel, buf.as_mut_ptr().cast(), needed, &raw mut needed) } == 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: filled by the call above with a TOKEN_MANDATORY_LABEL whose SID
    // points into `buf`, alive for the reads; the SID is validated first, and
    // its sub-authority count is read before indexing the last one.
    unsafe {
        let label = &*buf.as_ptr().cast::<TOKEN_MANDATORY_LABEL>();
        let sid = label.Label.Sid;
        if sid.is_null() || IsValidSid(sid) == 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "not a valid integrity SID"));
        }
        let count = *GetSidSubAuthorityCount(sid);
        if count == 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "an integrity SID without a level"));
        }
        Ok(*GetSidSubAuthority(sid, u32::from(count) - 1))
    }
}

/// The integrity RID of this process.
fn current_integrity_rid() -> io::Result<u32> {
    let mut token: HANDLE = std::ptr::null_mut();
    // SAFETY: the pseudo-handle of the current process needs no closing; the
    // token handle goes into a guard.
    if unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &raw mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    token_integrity_rid(&OwnedHandle(token))
}

/// The integrity RID of process `pid`.
fn process_integrity_rid(pid: u32) -> io::Result<u32> {
    // SAFETY: plain Win32 calls; both handles go into guards.
    let process = OwnedHandle(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) });
    if process.0.is_null() {
        return Err(io::Error::last_os_error());
    }
    let mut token: HANDLE = std::ptr::null_mut();
    // SAFETY: a live process handle (checked); the token goes into a guard.
    if unsafe { OpenProcessToken(process.0, TOKEN_QUERY, &raw mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    token_integrity_rid(&OwnedHandle(token))
}

/// The user SID process `pid` runs as.
fn process_user(pid: u32) -> io::Result<Sid> {
    // SAFETY: plain Win32 calls; both handles go into guards.
    let process = OwnedHandle(unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) });
    if process.0.is_null() {
        return Err(io::Error::last_os_error());
    }
    let mut token: HANDLE = std::ptr::null_mut();
    // SAFETY: a live process handle (checked); the token goes into a guard.
    if unsafe { OpenProcessToken(process.0, TOKEN_QUERY, &raw mut token) } == 0 {
        return Err(io::Error::last_os_error());
    }
    token_user(&OwnedHandle(token))
}

/// Does the process at the other end of `pipe` run as our user?
fn peer_is_us(pipe: HANDLE, server_side: bool) -> io::Result<bool> {
    Ok(process_user(peer_pid(pipe, server_side)?)?.equals(&current_user()?))
}

/// The process id at the other end of `pipe`.
fn peer_pid(pipe: HANDLE, server_side: bool) -> io::Result<u32> {
    let mut pid = 0u32;
    // SAFETY: a live pipe handle owned by the caller; `pid` outlives the call.
    let ok = unsafe {
        if server_side {
            GetNamedPipeClientProcessId(pipe, &raw mut pid)
        } else {
            GetNamedPipeServerProcessId(pipe, &raw mut pid)
        }
    };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(pid)
}

/// May the client at the other end of the server's `pipe` drive us? Its
/// integrity level must not be lower than ours: a non-elevated process of the
/// same user cannot drive an elevated Astral. Any API error is a refusal.
fn client_integrity_ok(pipe: HANDLE) -> io::Result<bool> {
    Ok(process_integrity_rid(peer_pid(pipe, true)?)? >= current_integrity_rid()?)
}

/// A security descriptor parsed from SDDL.
struct Descriptor(Local);

impl Descriptor {
    fn from_sddl(sddl: &str) -> io::Result<Self> {
        let w = wide(sddl);
        let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
        // SAFETY: a NUL-terminated wide string in; `sd` receives a
        // LocalAlloc'd descriptor that the guard frees.
        if unsafe { ConvertStringSecurityDescriptorToSecurityDescriptorW(w.as_ptr(), SDDL_REVISION_1, &raw mut sd, std::ptr::null_mut()) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(Self(Local(sd)))
    }

    fn dacl(&self) -> io::Result<*mut ACL> {
        let (mut present, mut defaulted) = (0, 0);
        let mut acl: *mut ACL = std::ptr::null_mut();
        // SAFETY: a valid descriptor owned by `self`; the ACL pointer points
        // into it and is used only while `self` lives.
        if unsafe { GetSecurityDescriptorDacl(self.0 .0, &raw mut present, &raw mut acl, &raw mut defaulted) } == 0 || present == 0 {
            return Err(io::Error::new(io::ErrorKind::InvalidData, "the descriptor has no DACL"));
        }
        Ok(acl)
    }
}

fn insecure(msg: String) -> TransportError {
    TransportError::Insecure(msg)
}

/// Create (or tighten) the directory: ours, not a reparse point, and a
/// protected DACL granting only our user.
///
/// # Errors
///
/// When the directory cannot be created, or exists in a state we will not
/// trust (a symlink or junction, or owned by someone else).
pub fn prepare_dir(paths: &DevPaths) -> Result<(), TransportError> {
    prepare_dir_with(paths, elevated_override())
}

/// The highest integrity RID Developer mode runs at: Medium, what a normal
/// user session has (`SECURITY_MANDATORY_MEDIUM_RID`).
const MEDIUM_RID: u32 = 0x2000;

/// Debug builds only (tests, CI, examples): `ASTRAL_DEV_ALLOW_ELEVATED=1` lets
/// Developer mode run elevated, because the GitHub Windows runner is. The
/// lookup is compiled out of release builds, which never read the variable.
#[cfg(debug_assertions)]
fn elevated_override() -> bool {
    std::env::var("ASTRAL_DEV_ALLOW_ELEVATED").as_deref() == Ok("1")
}

#[cfg(not(debug_assertions))]
fn elevated_override() -> bool {
    false
}

/// Developer mode does not run above Medium integrity (Astral run as
/// administrator). Resolving the directory by name while elevated would let a
/// same-user process steer an elevated rewrite of a system folder's DACL and
/// owner, so the process refuses instead of trying to make that safe.
fn integrity_allowed(rid: u32, allow_elevated: bool) -> Result<(), TransportError> {
    if rid > MEDIUM_RID && !allow_elevated {
        return Err(insecure(
            "Developer mode (MCP) does not run while Astral runs as administrator. Restart Astral without 'Run as administrator'.".into(),
        ));
    }
    Ok(())
}

/// [`prepare_dir`] with the elevation decision passed in (tests choose it
/// without touching the process environment).
fn prepare_dir_with(paths: &DevPaths, allow_elevated: bool) -> Result<(), TransportError> {
    // Fail closed: an unreadable level is a refusal (the `?`).
    integrity_allowed(current_integrity_rid()?, allow_elevated)?;
    if let Some(parent) = paths.dir.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let created = match std::fs::create_dir(&paths.dir) {
        Ok(()) => true,
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => false,
        Err(e) => return Err(e.into()),
    };
    // `is_symlink` is true for every name-surrogate reparse point on Windows
    // (symbolic links and junctions alike).
    let meta = std::fs::symlink_metadata(&paths.dir)?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(insecure(format!("{} is not a plain directory", paths.dir.display())));
    }
    let me = current_user()?;
    let name = wide_os(paths.dir.as_os_str());
    let owner = owner_of(&paths.dir)?;
    if !owner_is_trusted(&owner, &me, created)? {
        return Err(insecure(format!("{} is owned by another user", paths.dir.display())));
    }
    let desc = Descriptor::from_sddl(&dir_sddl(&me.to_string_sid()?))?;
    // SAFETY: a NUL-terminated path and a DACL that lives in `desc` for the
    // duration of the call. PROTECTED drops inherited ACEs: only ours remain.
    let rc = unsafe {
        SetNamedSecurityInfoW(
            name.as_ptr(),
            SE_FILE_OBJECT,
            DACL_SECURITY_INFORMATION | PROTECTED_DACL_SECURITY_INFORMATION,
            std::ptr::null_mut(),
            std::ptr::null_mut(),
            desc.dacl()?,
            std::ptr::null(),
        )
    };
    if rc != 0 {
        return Err(io::Error::from_raw_os_error(rc.cast_signed()).into());
    }
    if !owner.equals(&me) {
        // Created by an elevated administrator (owner: the group). Hand the
        // directory to the user so every later run, elevated or not, passes
        // the plain owner check. The new DACL gave the user full control, which
        // includes WRITE_OWNER. Failing here is a refusal, never a fallback.
        // SAFETY: a NUL-terminated path and a SID buffer (`me`) that outlives
        // the call; only the owner is set.
        let rc = unsafe {
            SetNamedSecurityInfoW(name.as_ptr(), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION, me.as_psid(), std::ptr::null_mut(), std::ptr::null(), std::ptr::null())
        };
        if rc != 0 {
            return Err(insecure(format!("{} could not be handed to the current user ({})", paths.dir.display(), io::Error::from_raw_os_error(rc.cast_signed()))));
        }
    }
    Ok(())
}

/// Write the token atomically (temp file + rename). The file inherits the
/// directory's owner-only DACL. A bridge reading the old token at that instant
/// can make the rename fail, so it is retried briefly.
///
/// # Errors
///
/// I/O errors.
pub fn write_token(paths: &DevPaths, token: &str) -> Result<(), TransportError> {
    use std::io::Write;
    let tmp = paths.dir.join(".token.tmp");
    let _ = std::fs::remove_file(&tmp);
    let mut f = std::fs::OpenOptions::new().write(true).create_new(true).open(&tmp)?;
    f.write_all(token.as_bytes())?;
    f.sync_all()?;
    drop(f);
    let mut last = None;
    for _ in 0..5 {
        match std::fs::rename(&tmp, &paths.token) {
            Ok(()) => return Ok(()),
            Err(e) => last = Some(e),
        }
        std::thread::sleep(Duration::from_millis(20));
    }
    let _ = std::fs::remove_file(&tmp);
    Err(last.map_or(TransportError::Insecure("could not write the token".into()), TransportError::from))
}

/// The pipe and the instance waiting for the next client.
///
/// There is always at least one instance while this lives: the next one is
/// created before a connected one is handed out, so the name is never free
/// for another process to take.
pub struct PipeListener {
    name: String,
    sddl: String,
    waiting: Option<NamedPipeServer>,
}

impl PipeListener {
    fn create(&self, first: bool) -> io::Result<NamedPipeServer> {
        let desc = Descriptor::from_sddl(&self.sddl)?;
        let mut sa = SECURITY_ATTRIBUTES {
            nLength: u32::try_from(std::mem::size_of::<SECURITY_ATTRIBUTES>()).unwrap_or(u32::MAX),
            lpSecurityDescriptor: desc.0 .0,
            bInheritHandle: 0,
        };
        let mut opts = ServerOptions::new();
        opts.first_pipe_instance(first).reject_remote_clients(true).access_inbound(true).access_outbound(true).pipe_mode(PipeMode::Byte);
        // SAFETY: `sa` and the descriptor it points to are valid for the
        // duration of the call (CreateNamedPipeW copies what it needs).
        unsafe { opts.create_with_security_attributes_raw(&self.name, (&raw mut sa).cast()) }
    }

    /// Wait for a client; hand it out if it runs as our user.
    ///
    /// # Errors
    ///
    /// I/O errors of the pipe.
    pub async fn accept(&mut self) -> io::Result<Accepted<NamedPipeServer>> {
        let server = match self.waiting.take() {
            Some(s) => s,
            None => self.create(false)?,
        };
        let connected = server.connect().await;
        // The next instance exists before this one is handed out or dropped.
        self.waiting = Some(self.create(false)?);
        connected?;
        let raw = server.as_raw_handle();
        Ok(match peer_is_us(raw, true) {
            Ok(true) => match client_integrity_ok(raw) {
                Ok(true) => Accepted::Peer(server),
                Ok(false) => Accepted::Refused("a process with a lower integrity level than Astral's".into()),
                Err(e) => Accepted::Refused(format!("could not read the client process's integrity level: {e}")),
            },
            Ok(false) => Accepted::Refused("a process of another user".into()),
            Err(e) => Accepted::Refused(format!("could not identify the client process: {e}")),
        })
    }
}

/// Create the pipe as its first instance.
///
/// # Errors
///
/// [`TransportError::Insecure`] when another process already holds the name
/// (another Astral of this user with Developer mode on, or a squatter), I/O
/// errors otherwise.
pub fn bind(paths: &DevPaths) -> Result<PipeListener, TransportError> {
    let me = current_user()?;
    let mut listener = PipeListener { name: paths.socket.to_string_lossy().into_owned(), sddl: pipe_sddl(&me.to_string_sid()?), waiting: None };
    match listener.create(true) {
        Ok(first) => {
            listener.waiting = Some(first);
            Ok(listener)
        }
        // ERROR_ACCESS_DENIED: FILE_FLAG_FIRST_PIPE_INSTANCE and the name exists.
        Err(e) if e.raw_os_error() == Some(5) => Err(insecure(format!(
            "the pipe {} is already held by another process (is another Astral running with Developer mode on?)",
            listener.name
        ))),
        Err(e) => Err(e.into()),
    }
}

/// Bridge side: open the pipe and check the server runs as our user before
/// anything (the token above all) is written to it.
///
/// # Errors
///
/// `Ok(Err(failure))` for "not running" / "busy for too long"; `Err` for a
/// server that is not ours or an I/O error.
pub async fn connect_pipe(paths: &DevPaths) -> Result<Result<NamedPipeClient, PipeOpenFailure>, TransportError> {
    let name = paths.socket.to_string_lossy().into_owned();
    let mut tries = 0;
    let client = loop {
        match ClientOptions::new().open(&name) {
            Ok(c) => break c,
            Err(e) => match classify_pipe_open(e.raw_os_error()) {
                PipeOpenFailure::Busy if tries < BUSY_TRIES => {
                    tries += 1;
                    tokio::time::sleep(BUSY_RETRY).await;
                }
                PipeOpenFailure::Busy => return Ok(Err(PipeOpenFailure::Busy)),
                PipeOpenFailure::NotRunning => return Ok(Err(PipeOpenFailure::NotRunning)),
                PipeOpenFailure::Other => return Err(e.into()),
            },
        }
    };
    match peer_is_us(client.as_raw_handle(), false) {
        Ok(true) => Ok(Ok(client)),
        Ok(false) => Err(insecure(format!("{name} is served by a process of another user; not sending the token"))),
        Err(e) => Err(insecure(format!("could not identify the process serving {name} ({e}); not sending the token"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_owner_rule_accepts_the_group_only_for_a_directory_created_here_by_an_elevated_process() {
        // (is me, is Administrators, created here, elevated)
        assert!(owner_rule(true, false, false, false), "our own user always");
        assert!(owner_rule(true, false, true, true));
        assert!(!owner_rule(false, true, false, true), "an existing Administrators-owned directory is never accepted");
        assert!(!owner_rule(false, true, true, false), "created here but not elevated");
        assert!(owner_rule(false, true, true, true), "created here by an elevated administrator");
        assert!(!owner_rule(false, false, true, true), "any other owner");
    }

    #[test]
    fn only_medium_or_lower_runs_unless_the_override_allows_it() {
        for rid in [0x1000, 0x2000] {
            assert!(integrity_allowed(rid, false).is_ok(), "{rid:#x}");
        }
        for rid in [0x2100, 0x3000, 0x4000] {
            let e = integrity_allowed(rid, false).unwrap_err().to_string();
            assert!(e.contains("does not run while Astral runs as administrator"), "{e}");
            assert!(integrity_allowed(rid, true).is_ok(), "{rid:#x} with the override");
        }
    }

    /// Meaningful only on an elevated runner (GitHub's is): there the real
    /// call must refuse without the override and must not have created anything.
    #[test]
    fn prepare_dir_refuses_an_elevated_process_without_the_override() {
        if current_integrity_rid().unwrap() <= MEDIUM_RID {
            return;
        }
        let t = tempfile::tempdir().unwrap();
        let paths = DevPaths::in_dir(t.path().join("dev"));
        assert!(matches!(prepare_dir_with(&paths, false), Err(TransportError::Insecure(_))));
        assert!(!paths.dir.exists());
        assert!(prepare_dir_with(&paths, true).is_ok());
    }

    #[test]
    fn a_process_reads_the_same_integrity_level_by_pid_and_by_its_own_token() {
        assert_eq!(process_integrity_rid(std::process::id()).unwrap(), current_integrity_rid().unwrap());
    }

    #[tokio::test]
    async fn a_pipe_client_of_the_same_process_is_accepted() {
        let t = tempfile::tempdir().unwrap();
        let paths = DevPaths::in_dir(t.path().join("dev"));
        let mut listener = bind(&paths).unwrap();
        let server = tokio::spawn(async move { listener.accept().await });
        let client = connect_pipe(&paths).await.unwrap();
        assert!(client.is_ok(), "the bridge side reaches the pipe");
        assert!(matches!(server.await.unwrap().unwrap(), Accepted::Peer(_)));
    }

    #[test]
    fn a_directory_created_here_ends_up_owned_by_the_user() {
        let t = tempfile::tempdir().unwrap();
        let paths = DevPaths::in_dir(t.path().join("dev"));
        prepare_dir_with(&paths, true).unwrap();
        assert!(owner_of(&paths.dir).unwrap().equals(&current_user().unwrap()));
        // A second run (the plain owner == me path) passes too.
        prepare_dir_with(&paths, true).unwrap();
    }

    /// Only where the process is an elevated administrator and may give an
    /// object that owner; elsewhere there is nothing to set up, and it returns.
    #[test]
    fn an_existing_directory_owned_by_administrators_is_refused() {
        if !runs_as_enabled_administrator().unwrap_or(false) {
            return;
        }
        let t = tempfile::tempdir().unwrap();
        let dir = t.path().join("dev");
        std::fs::create_dir(&dir).unwrap();
        let admins = administrators_sid().unwrap();
        let name = wide_os(dir.as_os_str());
        // SAFETY: a NUL-terminated path and a SID buffer that outlives the call.
        let rc = unsafe { SetNamedSecurityInfoW(name.as_ptr(), SE_FILE_OBJECT, OWNER_SECURITY_INFORMATION, admins.as_psid(), std::ptr::null_mut(), std::ptr::null(), std::ptr::null()) };
        if rc != 0 || !owner_of(&dir).unwrap().equals(&admins) {
            return; // this token may not assign that owner: nothing to test
        }
        assert!(matches!(prepare_dir_with(&DevPaths::in_dir(&dir), true), Err(TransportError::Insecure(_))));
    }

    #[test]
    fn our_own_process_is_at_least_as_trusted_as_itself() {
        let rid = current_integrity_rid().unwrap();
        assert!(rid >= 0x1000, "{rid:#x}");
    }
}
