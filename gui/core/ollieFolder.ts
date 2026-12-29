import type { Files } from "./queue"

const script = String.raw`
import fcntl, hashlib, json, os, secrets, stat, sys

os.umask(0o077)
spec = json.load(sys.stdin)
root = spec["directory"]
if not os.path.isabs(root) or os.path.realpath(root) != root:
    sys.exit(1)
flags = os.O_DIRECTORY | os.O_NOFOLLOW | os.O_RDONLY
parent = os.open(root, flags)
try:
    os.mkdir(".opencode", mode=0o700, dir_fd=parent)
except FileExistsError:
    pass
folder = os.open(".opencode", flags, dir_fd=parent)
fcntl.flock(folder, fcntl.LOCK_EX)
identity = [str(n) for n in (os.fstat(parent).st_dev, os.fstat(parent).st_ino, os.fstat(folder).st_dev, os.fstat(folder).st_ino)]
if spec.get("identity", identity) != identity:
    sys.exit(1)

def path(name):
    if name not in ("queue", "settings", "icp"):
        sys.exit(1)
    return "smore-linkedin-" + name + ".json"

def load(file):
    try:
        fd = os.open(file, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            sys.exit(1)
        return stream.read().decode("utf-8")

def digest(text):
    return hashlib.sha256(text.encode("utf-8")).hexdigest() if text is not None else ""

if "updates" not in spec:
    before = load(path(spec["name"]))
    version = digest(before)
    if spec.get("version", version) != version:
        sys.exit(1)
    offset = spec["offset"]
    part = (before or "")[offset:offset+524288]
    end = offset + len(part)
    print(json.dumps(dict(identity=identity, version=version, part=part, next=end if end < len(before or "") else None)))
    sys.exit(0)
versions = {}
originals = {}
staged = {}
try:
    for update in spec["updates"]:
        name = update["name"]
        file = path(name)
        before = load(file)
        if file in originals or digest(before) != update["version"]:
            sys.exit(1)
        originals[file] = before
        temp = "." + file + "." + secrets.token_hex(16)
        with os.fdopen(os.open(temp, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600, dir_fd=folder), "wb") as stream:
            staged[file] = temp
            stream.write(update["write"].encode("utf-8"))
            stream.flush()
            os.fsync(stream.fileno())
        versions[name] = digest(update["write"])
    if any(load(file) != before for file, before in originals.items()):
        sys.exit(1)
    if not os.path.samestat(os.stat(os.path.join(root, ".opencode"), follow_symlinks=False), os.fstat(folder)):
        sys.exit(1)
    for file, temp in staged.items():
        os.replace(temp, file, src_dir_fd=folder, dst_dir_fd=folder)
    os.fsync(folder)
finally:
    for temp in staged.values():
        try:
            os.unlink(temp, dir_fd=folder)
        except FileNotFoundError:
            pass
print(json.dumps(dict(versions=versions)))
`

export function OllieFolder(process: ProcessService, directory: string, session: string, current: () => boolean,
    validate: (value: Files[keyof Files], kind: keyof Files) => boolean) {
  const saved = new Map<keyof Files, { version: string; sessions: Record<string, unknown> }>()
  let identity: string[] | undefined
  let writing = Promise.resolve()
  function check() {
    if (!current()) throw new Error("Session changed")
  }
  async function access(request: object) {
    check()
    const result = await process.RunAsync({
      program: "openwork-python", args: ["-I", "-S", "-B", "-c", script], timeout: 30,
      stdin: JSON.stringify({ directory, identity, ...request }),
    })
    check()
    if (!result.ok) throw new Error("Couldn’t verify Ollie’s folder. Reload before continuing.")
    return JSON.parse(result.stdout)
  }
  async function read<K extends keyof Files>(name: K, fallback: Files[K]): Promise<Files[K]> {
    await writing
    let version: string | undefined
    let offset = 0
    const parts: string[] = []
    for (;;) {
      const data = await access({ name, offset, version })
      if (typeof data.version !== "string" || !/^(?:[0-9a-f]{64})?$/.test(data.version)) throw new Error("Invalid saved data")
      const id = data.identity
      if (!Array.isArray(id) || id.length !== 4 || (identity && JSON.stringify(identity) !== JSON.stringify(id)) ||
          (version !== undefined && data.version !== version) || typeof data.part !== "string") throw new Error("Session changed")
      identity = id
      version = data.version as string
      parts.push(data.part)
      if (data.next === null) break
      if (!Number.isSafeInteger(data.next) || data.next <= offset) throw new Error("Invalid saved data")
      offset = data.next
    }
    const data = version ? JSON.parse(parts.join("")) : { version: 1, sessions: {} }
    if (data?.version !== 1 || !data.sessions || typeof data.sessions !== "object" || Array.isArray(data.sessions)) {
      throw new Error("Invalid saved data")
    }
    if (!Object.hasOwn(data.sessions, session)) {
      saved.set(name, { version, sessions: data.sessions })
      return fallback
    }
    const value = data.sessions[session]
    if (!validate(value, name)) throw new Error("Invalid saved data")
    saved.set(name, { version, sessions: data.sessions })
    return value
  }
  function commit(entries: [keyof Files, Files[keyof Files]][]) {
    const copies: typeof entries = JSON.parse(JSON.stringify(entries))
    const result = writing.then(async () => {
      const next = new Map<keyof Files, Record<string, unknown>>()
      const updates = copies.map(([name, copy]) => {
        const before = saved.get(name)
        if (!identity || !before || !validate(copy, name)) throw new Error("Invalid saved data")
        const sessions = { ...before.sessions, [session]: copy }
        next.set(name, sessions)
        return { name, version: before.version, write: JSON.stringify({ version: 1, sessions }) }
      })
      const { versions } = await access({ updates })
      for (const name of next.keys()) {
        if (typeof versions?.[name] !== "string" || !/^[0-9a-f]{64}$/.test(versions[name])) throw new Error("Invalid saved data")
      }
      for (const [name, sessions] of next) saved.set(name, { version: versions[name], sessions })
    })
    writing = result.catch(() => {})
    return result
  }
  function write<K extends keyof Files>(name: K, value: Files[K]) {
    return commit([[name, value]])
  }
  function saveTargeting(settings: Files["settings"], icp: NonNullable<Files["icp"]>) {
    return commit([["settings", settings], ["icp", icp]])
  }
  return { read, write, saveTargeting }
}
