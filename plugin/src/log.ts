export class Log {
  lines: { level: "info" | "warn" | "error"; msg: string }[] = [];
  info(msg: string) { this.lines.push({ level: "info", msg }); }
  warn(msg: string) { this.lines.push({ level: "warn", msg }); }
  error(msg: string) { this.lines.push({ level: "error", msg }); }
  get warnings() { return this.lines.filter((l) => l.level !== "info").length; }
}
