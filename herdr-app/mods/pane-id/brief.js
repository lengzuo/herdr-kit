// The brief of one terminal, as mods/briefing/brief.py writes it into ~/.config/herdr-app/briefs/.

import { div } from "gpui-kit";
import { appHome, readTextFile } from "herdr";

const OWNER = { you: "You", agent: "Agent", close: "Close" };

export const briefsDir = () => `${appHome()}/briefs`;

// `paths`: what watchFolder(briefsDir()) reports. No path, or the folder itself, means that any brief can be new.
export const touchesBrief = (paths, terminal) =>
  !paths.length || paths.some((path) => path.endsWith("/briefs") || path.endsWith(`/briefs/${terminal}.json`));

export async function loadBrief(terminal) {
  // brief.py writes no brief for a terminal on another machine ("vps/t7").
  if (!terminal || terminal.includes("/")) return null;
  try {
    const text = await readTextFile(`${briefsDir()}/${terminal}.json`);
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  }
}

export function age(ms) {
  if (!ms) return "";
  const m = Math.floor((Date.now() - ms) / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export function ownerTag(t, owner) {
  const o = OWNER[owner] ? owner : "you";
  const [bg, fg] = o === "you" ? [t.accent, t.accent_foreground] : o === "agent" ? [t.working + "30", t.working] : [t.raised, t.muted];
  return div().flex_none().px(6).rounded(4).bg(bg).text_color(fg).text_size(10.5).font_semibold().child(OWNER[o]);
}
