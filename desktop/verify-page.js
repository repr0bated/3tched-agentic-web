// Checks a transcript file the visitor picks. Nothing leaves the browser.
import { verifyTranscript } from "./lib/transcript.js";

const log = document.getElementById("verify-log");

function line(text, kind) {
  const item = document.createElement("li");
  item.className = kind;
  item.textContent = text;
  log.append(item);
}

document.getElementById("transcript-file").addEventListener("change", async (event) => {
  log.replaceChildren();
  const file = event.target.files[0];
  if (!file) {
    return;
  }
  let transcript;
  try {
    transcript = JSON.parse(await file.text());
  } catch {
    line("The file is not JSON.", "bad");
    return;
  }
  const result = await verifyTranscript(transcript);
  for (const answer of result.answers) {
    line(answer.ok ? `Answer at event ${answer.seq}: spoken by ${transcript.binding.principal}` : `Answer at event ${answer.seq}: ${answer.reason}`, answer.ok ? "ok" : "bad");
  }
  line(result.ok ? `Every answer verified, chain checked from genesis to event ${result.head.seq}.` : result.reason, result.ok ? "ok" : "bad");
});
