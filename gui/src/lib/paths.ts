// Parent directory of a path, with the home dir replaced by "~".
// e.g. "/Users/alice/work/myapp" → "~/work". Used to disambiguate
// same-named projects in different directories.
export function parentDirLabel(path: string): string {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  parts.pop();
  const parent = '/' + parts.join('/');
  return parent.replace(/^\/(Users|home)\/[^/]+/, '~');
}
