/**
 * Runs once when a server instance starts (Next.js `register`). The only thing it does is start Autopilot's in-process timer, and only when the server is started with AUTOPILOT_TICK=inprocess
 * (CR-018, lib/server/autopilot-runner.ts). With the variable absent, or on the edge runtime, it does nothing.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  if ((process.env.AUTOPILOT_TICK ?? "").trim().toLowerCase() !== "inprocess") return;
  const { startAutopilotTimer } = await import("./lib/server/autopilot-runner");
  startAutopilotTimer();
}
