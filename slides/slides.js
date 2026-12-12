// Arrows, space or a click to move. F for full screen.
const slides = [...document.querySelectorAll("section")];
const WORDS = /\b(select|from|left|join|on|where|and|or|not|in|exists|group by|order by|having|limit|as|create|view|index|insert into|values|update|set|delete|begin|commit|rollback|count|sum|check|unique)\b|\?/gi;
const SMALLEST = 40;

document.querySelectorAll("pre").forEach((pre) => {
  pre.innerHTML = pre.innerHTML.replace(WORDS, "<b>$&</b>");
});

// Shrink big text and code until the slide holds it. This runs before the slides are scaled.
const ROOM = { width: 1680, height: 900, lane: 440 };
function isTooBig(slide) {
  const boxes = [...slide.children]
    .filter((child) => !child.matches("img, .panel"))
    .map((child) => child.getBoundingClientRect());
  const gaps = parseFloat(getComputedStyle(slide).rowGap) * (slide.children.length - 1);
  const height = boxes.reduce((sum, box) => sum + box.height, slide.matches(".lot, .title") ? 0 : gaps);
  const panel = slide.querySelector(".panel") ? 300 : 0;
  const room = slide.matches(".lot") ? ROOM.lane : ROOM.height;
  return height + panel > room;
}
for (const slide of slides) {
  for (const text of slide.querySelectorAll("h1, pre")) {
    let size = parseFloat(getComputedStyle(text).fontSize);
    const isWide = () => text.scrollWidth > Math.min(ROOM.width, text.clientWidth + 1);
    while ((isTooBig(slide) || isWide() || text.offsetWidth > ROOM.width) && size > SMALLEST) {
      text.style.fontSize = `${(size -= 4)}px`;
    }
  }
}
document.documentElement.classList.add("live");

let now = 0;
function go(n) {
  now = Math.min(Math.max(n, 0), slides.length - 1);
  slides.forEach((slide, k) => slide.classList.toggle("on", k === now));
  history.replaceState(null, "", `#${now + 1}`);
}
const fromAddress = () => go((parseInt(location.hash.slice(1), 10) || 1) - 1);
function fit() {
  document.documentElement.style.setProperty("--scale", Math.min(innerWidth / 1920, innerHeight / 1080));
}

addEventListener("resize", fit);
addEventListener("hashchange", fromAddress);
addEventListener("click", () => go(now + 1));
addEventListener("keydown", (event) => {
  if (["ArrowRight", "PageDown", " "].includes(event.key)) go(now + 1);
  if (["ArrowLeft", "PageUp"].includes(event.key)) go(now - 1);
  if (event.key.toLowerCase() === "f") document.documentElement.requestFullscreen();
});
fit();
fromAddress();
requestAnimationFrame(() => requestAnimationFrame(() => document.documentElement.classList.add("ready")));
