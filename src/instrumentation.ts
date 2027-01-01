/** Starts the paper-trading loop with the server, so it resumes by itself after a restart. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startBotLoop } = await import("./lib/bot/runner");
    startBotLoop();
  }
}
