import { execFileSync } from "node:child_process"
import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs"
import { join, resolve } from "node:path"
import { check, files, manifest } from "./check-rules.ts"

export function syncCamp(root: string, camp: string, template?: string) {
  check(root)
  const { id, version } = manifest(root)
  const source = join(root, "gui")
  const desktop = join(realpathSync(camp), "packages/desktop")
  const script = join(desktop, "scripts/sync-smore-plugin.mjs")
  const plugins = join(desktop, "plugins")
  const target = join(plugins, id)
  const notice = join(desktop, "THIRD_PARTY_NOTICES.md")
  const noticeInfo = lstatSync(notice)
  if (realpathSync(plugins) !== plugins || !noticeInfo.isFile() || noticeInfo.nlink !== 1 ||
      realpathSync(script) !== script || !lstatSync(script).isFile()) throw new Error("Invalid Camp checkout")
  const names = files(source)
  if (!names.includes("core/runtime.ts") || !names.includes("init.ts")) throw new Error("Expected a sidebar plugin")
  if (lstatSync(target, { throwIfNoEntry: false })) {
    const previous = files(target)
    if (previous.some(name => !names.includes(name) || lstatSync(join(target, name)).nlink !== 1) ||
        !previous.includes("core/runtime.ts") || !existsSync(join(target, "plugin.toml")) ||
        (Bun.TOML.parse(readFileSync(join(target, "plugin.toml"), "utf8")) as { id: string }).id !== id) {
      throw new Error("Review existing plugin files before syncing")
    }
  }
  const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" }).trim()
  if (realpathSync(git("rev-parse", "--show-toplevel")) !== realpathSync(root) ||
      git("ls-tree", "-r", "--name-only", "-z", "HEAD", "--", "gui", "package.json", "LICENSE").split("\0").sort().join("\0") !==
        ["", "LICENSE", "package.json", ...names.map(name => `gui/${name}`)].sort().join("\0") ||
      git("status", "--porcelain", "--untracked-files=all", "--", "gui", "package.json", "LICENSE")) {
    throw new Error("Commit the plugin before syncing")
  }
  const commit = git("rev-parse", "HEAD")
  const args = [script, realpathSync(root)]
  if (template) args.push(realpathSync(template))
  execFileSync(process.execPath, args, { cwd: root, stdio: "inherit" })
  check(target, true)
  if (JSON.stringify(files(target)) !== JSON.stringify(names) ||
      names.some(name => !readFileSync(join(source, name)).equals(readFileSync(join(target, name))))) {
    throw new Error("Plugin files differ")
  }
  const sections = readFileSync(notice, "utf8").split(/^---\n\n/m).filter(section => section.startsWith(`## ${id}\n`))
  const pin = `[${id} v${version}](https://github.com/teslashibe/${id}/tree/${commit})`
  if (sections.length !== 1 || !sections[0].includes(pin) || !sections[0].includes(readFileSync(join(root, "LICENSE"), "utf8").trim())) {
    throw new Error("Expected one Camp notice with the plugin revision and license")
  }
  return target
}

if (import.meta.main) {
  const args = process.argv.slice(2).filter(arg => arg !== "--")
  if (args.length < 1 || args.length > 2) throw new Error("Usage: bun run sync-camp -- <Camp checkout> [trusted template checkout]")
  syncCamp(resolve(import.meta.dir, ".."), args[0], args[1])
}
