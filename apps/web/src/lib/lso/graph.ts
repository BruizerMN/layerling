/**
 * RESEARCH PROTOTYPE (LSO): link resolution, dependency rules and Package Project, as pure logic over a small file
 * system interface, so failures can be injected. It follows the decisions approved on 2026-12-08: identity validates every
 * candidate, never a filename; packaged copies get fresh identities and package-local references; originals are only read.
 */
export type Version = { documentId: string; designContentHash: string; publishedContentHash: string };
export type Link = {
  /** Document-local: instances refer to this, never to a document id. */
  key: string;
  accepted: Version;
  /** Every linked document the accepted version itself uses, at any depth, hidden instances included. */
  closure: Version[];
  hint: { path: string; packageLocal?: boolean };
};
export type Document = Version & { revisionId: string; links: Link[] };

export type Files = {
  /** Null when there is nothing readable there. */
  read(path: string): Document | null;
  write(path: string, document: Document): void;
  list(folder: string): string[];
  makeFolder(path: string): void;
  rename(from: string, to: string): void;
  remove(path: string): void;
  exists(path: string): boolean;
};

export const folderOf = (path: string) => path.slice(0, path.lastIndexOf("/"));
export const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const under = (folder: string, path: string) => (path.startsWith("/") ? path : `${folder}/${path}`);

export type Resolution =
  | { status: "current" | "design-only" | "changed"; path: string; document: Document }
  | { status: "ambiguous"; candidates: string[] }
  | { status: "missing"; strangers: string[] };

/**
 * Where a link's document is now. The hint, then `Links` beside the referring document, then its folder; a package-local
 * reference looks nowhere else. A file of another identity at the hinted place is reported, never used.
 */
export function resolveLink(files: Files, from: string, link: Link): Resolution {
  const folder = folderOf(from);
  const hinted = under(folder, link.hint.path);
  const places = link.hint.packageLocal ? [hinted] : [hinted, ...files.list(`${folder}/Links`), ...files.list(folder)];
  const matches: { path: string; document: Document }[] = [];
  const strangers: string[] = [];
  for (const path of new Set(places)) {
    if (path === from) continue;
    const document = files.read(path);
    if (!document) continue;
    if (document.documentId === link.accepted.documentId) matches.push({ path, document });
    else if (path === hinted) strangers.push(path);
  }
  if (!matches.length) return { status: "missing", strangers };
  // The hinted file wins while it holds the identity. Otherwise copies that differ are the person's to choose between.
  const first = matches.find((match) => match.path === hinted) ?? matches[0];
  if (first.path !== hinted && new Set(matches.map((match) => `${match.document.designContentHash} ${match.document.publishedContentHash}`)).size > 1) {
    return { status: "ambiguous", candidates: matches.map((match) => match.path) };
  }
  const { document } = first;
  const status = document.publishedContentHash !== link.accepted.publishedContentHash ? "changed" : document.designContentHash !== link.accepted.designContentHash ? "design-only" : "current";
  return { status, path: first.path, document };
}

/** Why `candidate` may not be linked into (or accepted by) `master`, or null. Uses published dependency lists only. */
export function cycleRefusal(master: { documentId: string }, candidate: Document): string | null {
  if (candidate.documentId === master.documentId) return "A document cannot link itself.";
  if (candidate.links.some((link) => link.accepted.documentId === master.documentId || link.closure.some((entry) => entry.documentId === master.documentId))) {
    return "That document already uses this one, so linking it would go in a circle.";
  }
  return null;
}

/** The dependency list a document publishes: its direct links and theirs, each version once. Never loads anything. */
export function closureOf(links: readonly Link[]): Version[] {
  const seen = new Map<string, Version>();
  for (const link of links) {
    for (const entry of [link.accepted, ...link.closure]) {
      seen.set(`${entry.documentId} ${entry.designContentHash} ${entry.publishedContentHash}`, { documentId: entry.documentId, designContentHash: entry.designContentHash, publishedContentHash: entry.publishedContentHash });
    }
  }
  return [...seen.values()];
}

export type Problem = { path: string; link: string; problem: "missing" | "ambiguous" | "changed" | "circular" | "too deep" | "unreadable" };
type Planned = { source: string; name: string; document: Document; designOnly: boolean };
export type PackagePlan = { top: Planned; linked: Planned[]; targets: Map<string, Planned>; problems: Problem[] };

const DEPTH_LIMIT = 32;
const versionKey = (version: Version) => `${version.documentId} ${version.designContentHash} ${version.publishedContentHash}`;

/** What a package would hold. Reads only; a malformed or circular graph ends in a problem, never in recursion. */
export function planPackage(files: Files, topPath: string, projectName: string): PackagePlan {
  const problems: Problem[] = [];
  const document = files.read(topPath);
  const top: Planned = { source: topPath, name: `${projectName}.hly`, document: document!, designOnly: false };
  const byVersion = new Map<string, Planned>();
  const targets = new Map<string, Planned>();
  const names = new Set<string>();
  const uniqueName = (name: string) => {
    const stem = name.replace(/\.hly$/i, "");
    let candidate = `${stem}.hly`;
    for (let n = 2; names.has(candidate.toLowerCase()); n += 1) candidate = `${stem} ${n}.hly`;
    names.add(candidate.toLowerCase());
    return candidate;
  };
  const visit = (planned: Planned, trail: string[]) => {
    for (const link of planned.document.links) {
      const fail = (problem: Problem["problem"]) => problems.push({ path: planned.source, link: link.key, problem });
      if (trail.includes(link.accepted.documentId)) { fail("circular"); continue; }
      if (trail.length >= DEPTH_LIMIT) { fail("too deep"); continue; }
      const found = resolveLink(files, planned.source, link);
      if (found.status === "missing") { fail("missing"); continue; }
      if (found.status === "ambiguous") { fail("ambiguous"); continue; }
      // Exactness: a visible difference from what this document shows is never packaged silently.
      if (found.status === "changed") { fail("changed"); continue; }
      const key = versionKey(found.document);
      let next = byVersion.get(key);
      const fresh = !next;
      if (!next) {
        next = { source: found.path, name: uniqueName(nameOf(found.path)), document: found.document, designOnly: found.status === "design-only" };
        byVersion.set(key, next);
      } else if (found.status === "design-only") next.designOnly = true;
      targets.set(`${planned.source} ${link.key}`, next);
      if (fresh) visit(next, [...trail, link.accepted.documentId]);
    }
  };
  if (!document) problems.push({ path: topPath, link: "", problem: "unreadable" });
  else visit(top, [document.documentId]);
  return { top, linked: [...byVersion.values()], targets, problems };
}

export type PackageOptions = { newId: () => string; /** Design-only differences the person chose to accept. */ useCurrent?: boolean };

/**
 * Writes the package beside its destination and renames it into place only when it verifies. Any failure removes the
 * partial folder. The originals are never written.
 */
export function packageProject(files: Files, topPath: string, destination: string, projectName: string, options: PackageOptions): { plan: PackagePlan; written: string[] } {
  const final = `${destination}/${projectName}`;
  if (files.exists(final)) throw new Error("Something with that name is already there.");
  const plan = planPackage(files, topPath, projectName);
  if (plan.problems.length) throw new Error(`The project cannot be packaged: ${plan.problems.map((entry) => `${entry.problem} (${nameOf(entry.path)})`).join(", ")}`);
  if (!options.useCurrent && plan.linked.some((entry) => entry.designOnly)) throw new Error("A linked document has changes that do not affect how it looks here.");
  const staging = `${final}.partial-${options.newId()}`;
  const ids = new Map([plan.top, ...plan.linked].map((entry) => [entry, options.newId()]));
  const rewritten = (entry: Planned, linkedFolder: string): Document => ({
    ...entry.document,
    documentId: ids.get(entry)!,
    revisionId: options.newId(),
    links: entry.document.links.map((link) => {
      const target = plan.targets.get(`${entry.source} ${link.key}`)!;
      const remap = (version: Version): Version => {
        const found = plan.linked.find((candidate) => candidate.document.documentId === version.documentId && candidate.document.publishedContentHash === version.publishedContentHash);
        return found ? { ...version, documentId: ids.get(found)! } : version;
      };
      return { key: link.key, accepted: { ...link.accepted, documentId: ids.get(target)!, designContentHash: target.document.designContentHash }, closure: link.closure.map(remap), hint: { path: `${linkedFolder}${target.name}`, packageLocal: true } };
    }),
  });
  try {
    files.makeFolder(staging);
    files.makeFolder(`${staging}/Links`);
    files.write(`${staging}/${plan.top.name}`, rewritten(plan.top, "Links/"));
    for (const entry of plan.linked) files.write(`${staging}/Links/${entry.name}`, rewritten(entry, ""));
    // Verification from the staged files alone: every link resolves inside the package, to the content it accepts.
    const staged = [`${staging}/${plan.top.name}`, ...plan.linked.map((entry) => `${staging}/Links/${entry.name}`)];
    for (const path of staged) {
      const copy = files.read(path);
      if (!copy) throw new Error(`${nameOf(path)} could not be read back.`);
      for (const link of copy.links) {
        const found = resolveLink(files, path, link);
        if (found.status !== "current" || !found.path.startsWith(`${staging}/`)) throw new Error(`${nameOf(path)} does not resolve inside the package.`);
      }
    }
    files.rename(staging, final);
  } catch (error) {
    files.remove(staging);
    throw error;
  }
  return { plan, written: [`${final}/${plan.top.name}`, ...plan.linked.map((entry) => `${final}/Links/${entry.name}`)] };
}
