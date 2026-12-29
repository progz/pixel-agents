/**
 * What an adopted session's Directory is called: the user's own name for it
 * where they gave one, else the name of the folder the session works in. A
 * project dir's name alone can't say it: the CLI turned every separator into a
 * dash there, so `client-site` and `client/site` read the same.
 */

import * as path from 'path';

import { readWorkingDirectory } from './directorySuggestions.js';
import { attributionDirectoryAt } from './worktreeAttribution.js';
import { projectDirNameOf } from './worktreeLocation.js';

/** `C:\…`, `C:/…` or `\\server\…` (a WSL share too): read as Windows wrote it,
 *  even on a Linux host. */
const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;

/** The folder `cwd` is in or under that the CLI filed the session by: a
 *  session keeps its project dir when it `cd`s into a subfolder. */
function projectFolder(cwd: string, projectDir: string): string | undefined {
  const p = WINDOWS_PATH.test(cwd) ? path.win32 : path;
  const wanted = path.basename(projectDir).toLowerCase();
  for (let folder = cwd; ; folder = p.dirname(folder)) {
    if (projectDirNameOf(folder)?.toLowerCase() === wanted) return folder;
    if (p.dirname(folder) === folder) return undefined;
  }
}

/** The end of a project dir's name: all there is to go by without a folder. */
export function directoryNameFromProjectDir(projectDir: string): string {
  const dirName = path.basename(projectDir);
  const parts = dirName.replace(/^-+/, '').split('-');
  return parts[parts.length - 1] || dirName;
}

/** The name of the folder a session works in; undefined when neither the
 *  signal's `cwd` nor its transcript says which. */
export function sessionDirectoryName(session: {
  cwd?: string;
  projectDir?: string;
  transcript?: string;
}): string | undefined {
  const { cwd, projectDir, transcript } = session;
  let folder = cwd && projectDir ? projectFolder(cwd, projectDir) : cwd;
  if (!folder) {
    // No cwd, or one the session has wandered off to: where it was started.
    const started = transcript ? readWorkingDirectory(transcript) : undefined;
    folder = (started && projectDir && projectFolder(started, projectDir)) || cwd || started;
  }
  if (!folder) return undefined;
  const p = WINDOWS_PATH.test(folder) ? path.win32 : path;
  return attributionDirectoryAt(folder)?.name ?? (p.basename(folder) || folder);
}
