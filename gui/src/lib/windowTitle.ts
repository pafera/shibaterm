export function tildify(path: string, homeDir: string): string {
  if (!homeDir) return path;
  if (path === homeDir) return '~';
  if (path.startsWith(homeDir + '/')) return '~' + path.slice(homeDir.length);
  return path;
}

export function formatWindowTitle(
  project: { name: string; path: string } | null,
  homeDir: string,
): string {
  if (project === null) return 'ShibaTerm - No Project Loaded';
  return `${project.name} (${tildify(project.path, homeDir)})`;
}
