//! The project each service row belongs to, so the panel can group rows.
//!
//! A process belongs to the nearest folder above its working directory that
//! holds `.astral/config.json` (kind `astral`) or `.git` (kind `git`, a
//! directory or a file: worktrees and submodules). The walk is bounded and
//! never reaches `$HOME` or `/`. A container belongs to its Compose project.
//! Only folder names and a project name from the user's own config are read.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use astral_mcp::services::{LocalService, ProjectKind, ProjectRef};

/// How many folders are checked, counting the working directory.
const MAX_LEVELS: usize = 12;
const MAX_NAME: usize = 80;

/// One-line name: control characters dropped, cut at [`MAX_NAME`].
fn clean(s: &str) -> String {
    s.chars().filter(|c| !c.is_control() && !astral_mcp::services::is_invisible_format(*c)).take(MAX_NAME).collect::<String>().trim().to_owned()
}

fn folder_name(dir: &Path) -> String {
    clean(&dir.file_name().map(|f| f.to_string_lossy().into_owned()).unwrap_or_default())
}

fn marker_at(dir: &Path) -> Option<ProjectRef> {
    let root = dir.to_string_lossy().into_owned();
    if dir.join(".astral").join("config.json").is_file() {
        let name = astral_mcp::project::load_config(dir)
            .ok()
            .flatten()
            .and_then(|c| c.project)
            .map(|p| clean(&p))
            .filter(|p| !p.is_empty())
            .unwrap_or_else(|| folder_name(dir));
        return Some(ProjectRef { root, name, kind: ProjectKind::Astral });
    }
    if std::fs::symlink_metadata(dir.join(".git")).is_ok() {
        return Some(ProjectRef { root, name: folder_name(dir), kind: ProjectKind::Git });
    }
    None
}

/// The project of a process working in `cwd`. `cache` remembers every folder
/// visited, for the rest of one scan.
pub fn find_root(cwd: &Path, home: Option<&Path>, cache: &mut HashMap<PathBuf, Option<ProjectRef>>) -> Option<ProjectRef> {
    if !cwd.is_absolute() {
        return None;
    }
    let mut visited: Vec<PathBuf> = Vec::new();
    let mut found = None;
    let mut dir = Some(cwd);
    for _ in 0..MAX_LEVELS {
        let Some(d) = dir else { break };
        if d.parent().is_none() || home == Some(d) {
            break;
        }
        if let Some(hit) = cache.get(d) {
            found = hit.clone();
            break;
        }
        visited.push(d.to_path_buf());
        if let Some(p) = marker_at(d) {
            found = Some(p);
            break;
        }
        dir = d.parent();
    }
    for v in visited {
        cache.insert(v, found.clone());
    }
    found
}

/// The project of a row: its Compose project for a container, else the one
/// around its process's working directory.
pub fn project_of(row: &LocalService, home: Option<&Path>, cache: &mut HashMap<PathBuf, Option<ProjectRef>>) -> Option<ProjectRef> {
    if let Some(c) = &row.container {
        let name = clean(c.compose_project.as_deref()?);
        if name.is_empty() {
            return None;
        }
        let root = c.compose_dir.as_deref().map_or_else(|| name.clone(), clean);
        return Some(ProjectRef { root, name, kind: ProjectKind::Compose });
    }
    let cwd = row.process.as_ref()?.cwd.as_deref()?;
    find_root(Path::new(cwd), home, cache)
}

/// Sets `project` on every row.
pub fn annotate(rows: &mut [LocalService], home: Option<&Path>) {
    let mut cache = HashMap::new();
    for r in rows {
        r.project = project_of(r, home, &mut cache);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use astral_mcp::services::{ContainerInfo, ProcessInfo};

    fn tmp() -> tempfile::TempDir {
        tempfile::tempdir().unwrap()
    }

    fn find(cwd: &Path, home: Option<&Path>) -> Option<ProjectRef> {
        find_root(cwd, home, &mut HashMap::new())
    }

    #[test]
    fn a_git_directory_is_the_root() {
        let t = tmp();
        let repo = t.path().join("shop");
        let deep = repo.join("apps/web");
        std::fs::create_dir_all(&deep).unwrap();
        std::fs::create_dir(repo.join(".git")).unwrap();
        let p = find(&deep, None).unwrap();
        assert_eq!((p.kind, p.name.as_str()), (ProjectKind::Git, "shop"));
        assert_eq!(p.root, repo.to_string_lossy());
    }

    #[test]
    fn a_git_file_counts_for_worktrees_and_submodules() {
        let t = tmp();
        let wt = t.path().join("wt");
        std::fs::create_dir_all(&wt).unwrap();
        std::fs::write(wt.join(".git"), "gitdir: /elsewhere\n").unwrap();
        assert_eq!(find(&wt, None).unwrap().kind, ProjectKind::Git);
    }

    #[test]
    fn the_walk_stops_at_home_and_never_claims_it() {
        let t = tmp();
        let home = t.path().join("home");
        let work = home.join("scratch/x");
        std::fs::create_dir_all(&work).unwrap();
        std::fs::create_dir(home.join(".git")).unwrap(); // a dotfiles repo in $HOME
        assert!(find(&work, Some(&home)).is_none());
        assert!(find(&home, Some(&home)).is_none());
        // Without the boundary the same folder would be found.
        assert!(find(&work, None).is_some());
    }

    #[test]
    fn the_walk_is_bounded() {
        let t = tmp();
        std::fs::create_dir(t.path().join(".git")).unwrap();
        let mut deep = t.path().to_path_buf();
        for i in 0..MAX_LEVELS {
            deep = deep.join(format!("d{i}"));
        }
        std::fs::create_dir_all(&deep).unwrap();
        assert!(find(&deep, None).is_none());
        assert!(find(deep.parent().unwrap(), None).is_some());
    }

    #[test]
    fn an_astral_config_names_the_project() {
        let t = tmp();
        let root = t.path().join("repo");
        let sub = root.join("svc");
        std::fs::create_dir_all(root.join(".astral")).unwrap();
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::create_dir(root.join(".git")).unwrap();
        std::fs::write(root.join(".astral/config.json"), r#"{"project":"devlab"}"#).unwrap();
        let p = find(&sub, None).unwrap();
        assert_eq!((p.kind, p.name.as_str()), (ProjectKind::Astral, "devlab"));
        // No "project" key: the folder name.
        std::fs::write(root.join(".astral/config.json"), "{}").unwrap();
        assert_eq!(find(&sub, None).unwrap().name, "repo");
    }

    #[test]
    fn rows_get_a_project_by_process_or_compose() {
        let t = tmp();
        let repo = t.path().join("api");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        let proc_row = LocalService {
            key: "p:3000".into(),
            process: Some(ProcessInfo { pid: 5, name: "node".into(), cwd: Some(repo.to_string_lossy().into()), started_ts: None }),
            ..LocalService::default()
        };
        let cont = LocalService {
            key: "c:abc".into(),
            container: Some(ContainerInfo { compose_project: Some("shop".into()), compose_dir: Some("/w/shop".into()), ..ContainerInfo::default() }),
            // A container row's helper process is never used.
            process: Some(ProcessInfo { pid: 6, name: "vpnkit".into(), cwd: Some(repo.to_string_lossy().into()), started_ts: None }),
            ..LocalService::default()
        };
        let bare = LocalService { key: "p:1".into(), ..LocalService::default() };
        let mut rows = vec![proc_row, cont, bare];
        annotate(&mut rows, None);
        assert_eq!(rows[0].project.as_ref().unwrap().name, "api");
        let c = rows[1].project.as_ref().unwrap();
        assert_eq!((c.kind, c.name.as_str(), c.root.as_str()), (ProjectKind::Compose, "shop", "/w/shop"));
        assert!(rows[2].project.is_none());
    }

    #[test]
    fn the_shape_is_camel_case_and_absent_when_none() {
        let p = ProjectRef { root: "/w/a".into(), name: "a".into(), kind: ProjectKind::Astral };
        assert_eq!(serde_json::to_string(&p).unwrap(), r#"{"root":"/w/a","name":"a","kind":"astral"}"#);
        let none = serde_json::to_value(LocalService::default()).unwrap();
        assert!(none.get("project").is_none());
    }
}
