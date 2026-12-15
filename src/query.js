// The first @ in a scoped name belongs to the name. A trailing @version
// selects a specific copy. Keep prerelease/build identifiers case sensitive.
export function packageQuery(input = '') {
  const value = input.trim();
  const spec = /^((?:@[^@/\s]+\/)?[^@/\s]+)@([^@/\s]+)$/.exec(value);
  return { name: (spec ? spec[1] : value).toLowerCase(), version: spec?.[2] };
}

export function matchesPackage(item, { name, version }, targetOnly = false) {
  if (!item || (version !== undefined && item.version !== version)) return false;
  return item.package.toLowerCase() === name || (!targetOnly && item.name.toLowerCase() === name);
}
