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
    CheckTokenMembership, CreateWellKnownSid, WinBuiltinAdministratorsSid, SECURITY_MAX_SID_SIZE, EqualSid, GetLengthSid, GetSecurityDescriptorDacl, GetTokenInformation, IsValidSid, TokenUser, ACL,
    DACL_SECURITY_INFORMATION, OWNER_SECURITY_INFORMATION, PROTECTED_DACL_SECURITY_INFORMATION, PSECURITY_DESCRIPTOR, PSID,
    SECURITY_ATTRIBUTES, TOKEN_QUERY, TOKEN_USER,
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

/// May `owner` own our dev directory? Our own user, always. An elevated
/// administrator's new objects are owned by `BUILTIN\Administrators` instead
/// of the user (Windows' default owner for an elevated token), so that group
/// is accepted too, but only while this very process holds it enabled. Any
/// other owner is refused.
fn owner_is_trusted(owner: &Sid, me: &Sid) -> io::Result<bool> {
    if owner.equals(me) {
        return Ok(true);
    }
    Ok(owner.equals(&administrators_sid()?) && runs_as_enabled_administrator()?)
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
    Ok(process_user(pid)?.equals(&current_user()?))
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
    if let Some(parent) = paths.dir.parent() {
        std::fs::create_dir_all(parent)?;
    }
    match std::fs::create_dir(&paths.dir) {
        Ok(()) => {}
        Err(e) if e.kind() == io::ErrorKind::AlreadyExists => {}
        Err(e) => return Err(e.into()),
    }
    // `is_symlink` is true for every name-surrogate reparse point on Windows
    // (symbolic links and junctions alike).
    let meta = std::fs::symlink_metadata(&paths.dir)?;
    if meta.file_type().is_symlink() || !meta.is_dir() {
        return Err(insecure(format!("{} is not a plain directory", paths.dir.display())));
    }
    let me = current_user()?;
    let name = wide_os(paths.dir.as_os_str());
    let mut owner: PSID = std::ptr::null_mut();
    let mut sd: PSECURITY_DESCRIPTOR = std::ptr::null_mut();
    // SAFETY: a NUL-terminated path; `owner` points into `sd`, which the guard
    // frees after the comparison.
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
        return Err(io::Error::from_raw_os_error(rc.cast_signed()).into());
    }
    let sd = Local(sd);
    // SAFETY: `owner` points into the live descriptor `sd`.
    let owner = unsafe { Sid::copy_from(owner) }?;
    drop(sd);
    if !owner_is_trusted(&owner, &me)? {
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
        Ok(match peer_is_us(server.as_raw_handle(), true) {
            Ok(true) => Accepted::Peer(server),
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
