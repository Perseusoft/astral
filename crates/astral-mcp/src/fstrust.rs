//! Who may write a file or folder that a later, unattended step trusts (the
//! background service's binary, a config the app refreshes on its own).
//!
//! The rule: owned by the user (or root, where the caller allows it), never
//! writable by "others", and writable by the group only when the group is one
//! that holds no one else:
//!
//! * the user's own private group (a user-private-group system such as most
//!   Linux distributions with `umask 002`: the group is named like the user, is
//!   the user's primary group and has no other member), or
//! * macOS `admin` (gid 80) on a folder owned by root: `/Applications` is
//!   `root:admin 0775`, and an administrator is root-equivalent already.
//!
//! Unix only: Windows has no owner or mode to read here (not verified on Windows).

use std::ffi::CStr;
use std::sync::OnceLock;

/// macOS's `admin` group.
pub const MACOS_ADMIN_GID: u32 = 80;

/// What counts as trusted for this user.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Trust {
    pub euid: u32,
    /// The user's private group, when they have one.
    pub private_gid: Option<u32>,
    /// A group whose members are root-equivalent (macOS `admin`).
    pub admin_gid: Option<u32>,
}

impl Trust {
    /// This process's user.
    #[must_use]
    pub fn current() -> Self {
        // SAFETY: geteuid has no preconditions and cannot fail.
        let euid = unsafe { libc::geteuid() };
        Self { euid, private_gid: private_group_gid(), admin_gid: cfg!(target_os = "macos").then_some(MACOS_ADMIN_GID) }
    }

    /// Why an entry owned by `uid:gid` with permission bits `mode` cannot be
    /// trusted, if it cannot. `allow_root`: root's entries count as ours.
    /// `sticky_root_ok`: a sticky, root-owned folder (`/tmp`) is accepted, as
    /// no one else can replace an entry in it.
    #[must_use]
    pub fn problem(&self, uid: u32, gid: u32, mode: u32, allow_root: bool, sticky_root_ok: bool) -> Option<&'static str> {
        if uid != self.euid && !(allow_root && uid == 0) {
            return Some("it is owned by another user");
        }
        if sticky_root_ok && uid == 0 && mode & 0o1000 != 0 {
            return None;
        }
        if mode & 0o002 != 0 {
            return Some("it is writable by other users");
        }
        if mode & 0o020 != 0 {
            let private = self.private_gid == Some(gid);
            let admin = uid == 0 && self.admin_gid == Some(gid);
            if !private && !admin {
                return Some("it is writable by a group");
            }
        }
        None
    }
}

fn cstr(p: *const libc::c_char) -> Option<String> {
    // SAFETY: `p` comes from a getpwuid_r/getgrgid_r result and is NUL-terminated or null.
    (!p.is_null()).then(|| unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned())
}

/// The user's primary group when it is private to them: named like the user,
/// and with no member but the user. Cached.
#[must_use]
pub fn private_group_gid() -> Option<u32> {
    static CACHE: OnceLock<Option<u32>> = OnceLock::new();
    *CACHE.get_or_init(|| {
        // SAFETY: the passwd and group structs are plain C data; the buffers
        // outlive every pointer read from them, which happens before return.
        unsafe {
            let uid = libc::geteuid();
            let gid = libc::getegid();
            let mut pbuf = vec![0u8; 8192];
            let mut pw: libc::passwd = std::mem::zeroed();
            let mut pres: *mut libc::passwd = std::ptr::null_mut();
            if libc::getpwuid_r(uid, &raw mut pw, pbuf.as_mut_ptr().cast(), pbuf.len(), &raw mut pres) != 0 || pres.is_null() {
                return None;
            }
            let user = cstr(pw.pw_name)?;
            let mut gbuf = vec![0u8; 65536];
            let mut gr: libc::group = std::mem::zeroed();
            let mut gres: *mut libc::group = std::ptr::null_mut();
            if libc::getgrgid_r(gid, &raw mut gr, gbuf.as_mut_ptr().cast(), gbuf.len(), &raw mut gres) != 0 || gres.is_null() {
                return None;
            }
            if cstr(gr.gr_name)? != user {
                return None;
            }
            let mut m = gr.gr_mem;
            while !m.is_null() && !(*m).is_null() {
                if cstr(*m)? != user {
                    return None;
                }
                m = m.add(1);
            }
            Some(gid)
        }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    const ME: u32 = 501;
    fn t() -> Trust {
        Trust { euid: ME, private_gid: Some(1000), admin_gid: Some(80) }
    }

    #[test]
    fn world_write_is_always_refused() {
        assert!(t().problem(ME, 1000, 0o757, true, false).is_some());
        assert!(t().problem(0, 80, 0o777, true, false).is_some());
        assert!(t().problem(ME, 1000, 0o755, true, false).is_none());
    }

    #[test]
    fn a_root_admin_0775_folder_is_trusted_but_no_other_group_writable_one() {
        assert!(t().problem(0, 80, 0o775, true, false).is_none(), "/Applications");
        assert!(t().problem(0, 81, 0o775, true, false).is_some(), "another group");
        assert!(t().problem(ME, 80, 0o775, true, false).is_some(), "admin counts only on root's folders");
        let linux = Trust { admin_gid: None, ..t() };
        assert!(linux.problem(0, 80, 0o775, true, false).is_some());
    }

    #[test]
    fn group_write_is_fine_only_in_the_users_private_group() {
        assert!(t().problem(ME, 1000, 0o664, false, false).is_none(), "umask 002 in a private group");
        assert!(t().problem(ME, 100, 0o664, false, false).is_some(), "a shared group such as users");
        let none = Trust { private_gid: None, ..t() };
        assert!(none.problem(ME, 1000, 0o664, false, false).is_some());
    }

    #[test]
    fn owner_and_sticky_root_rules() {
        assert!(t().problem(502, 1000, 0o700, true, false).is_some());
        assert!(t().problem(0, 0, 0o755, false, false).is_some(), "root is not us unless allowed");
        assert!(t().problem(0, 0, 0o1777, true, true).is_none(), "/tmp");
        assert!(t().problem(0, 0, 0o777, true, true).is_some(), "not sticky");
    }
}
