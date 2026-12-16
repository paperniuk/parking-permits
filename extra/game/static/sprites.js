"use strict";

/* Top-down car and motorcycle sprites, in the style of slides/img/lot.svg.
   Shared by the projector screen and the phone screen. Colours come from
   vehicle.color; the plate is drawn on the back of the car. */

window.Sprites = (function () {
  const BIKE_MODELS = new Set(["CBR500R", "MT-07", "Ninja 400"]);

  /* colour -> [dark, light] body shades */
  const COLOR_PAIRS = {
    White: ["8d949a", "dfe4e8"],
    Black: ["14171a", "2a2f34"],
    Red: ["5a1f1c", "96352e"],
    Blue: ["123a63", "2f6fb8"],
    Silver: ["8d949a", "c3c8cc"],
    Grey: ["3c4248", "5b636b"],
    Green: ["1d3a2c", "35604c"],
    Yellow: ["6b5a17", "a89033"],
  };

  function pair(color) {
    return COLOR_PAIRS[color] || COLOR_PAIRS.Grey;
  }

  function esc(text) {
    return String(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }

  function carSprite(color, plate) {
    const [dark, light] = pair(color);
    return `
      <rect x="-54" y="-96" width="116" height="208" rx="34" fill="#000" opacity=".38"/>
      <path d="M-44 -70Q-44 -104 0 -106Q44 -104 44 -70L48 60Q48 104 0 106Q-48 104 -48 60z" fill="#${dark}"/>
      <path d="M-38 -68Q-36 -98 0 -100Q36 -98 38 -68L40 58Q40 96 0 98Q-40 96 -40 58z" fill="#${light}"/>
      <path d="M-36 -40Q0 -58 36 -40L30 -8Q0 -16 -30 -8z" fill="#0b0f14"/>
      <path d="M-30 62Q0 54 30 62L34 80Q0 90 -34 80z" fill="#0b0f14"/>
      <path d="M-37 -32L-32 -6L-32 56L-38 70z M37 -32L32 -6L32 56L38 70z" fill="#0b0f14"/>
      <path d="M-27 -4Q0 -11 27 -4L26 52Q0 46 -26 52z" fill="#fff" opacity=".10"/>
      <path d="M-55 -30h9v12h-9z M46 -30h9v12h-9z" fill="#${dark}"/>
      <path d="M-36 -88q8 -8 16 -9l-2 9q-8 2 -14 8z M36 -88q8 -8 16 -9l2 9q8 2 14 8z" fill="#aab4bd"/>
      <path d="M-38 88l14 8h-12z M38 88l-14 8h-12z" fill="#b3261e"/>
      <rect class="outline" x="-48" y="-110" width="96" height="220" rx="16" fill="none" stroke="#ff6b5e" stroke-width="4"/>
      <g transform="translate(0 90)"><g class="plateg">
        <rect x="-48" y="-16" width="96" height="32" rx="4" fill="#f7f9fa"/>
        <text x="0" y="10" text-anchor="middle" font-family="DIN Alternate, Bahnschrift, Arial Narrow, sans-serif"
          font-size="30" font-weight="600" fill="#14181c">${esc(plate)}</text>
      </g></g>`;
  }

  function bikeSprite(color, plate) {
    const [, light] = pair(color);
    return `
      <rect x="-8" y="-46" width="16" height="26" rx="7" fill="#0b0f14"/>
      <rect x="-8" y="20" width="16" height="26" rx="7" fill="#0b0f14"/>
      <rect x="-18" y="-26" width="36" height="5" rx="2.5" fill="#0b0f14"/>
      <circle cx="-19" cy="-24" r="3.5" fill="#aab4bd"/>
      <circle cx="19" cy="-24" r="3.5" fill="#aab4bd"/>
      <path d="M-10 -22Q-12 6 0 22Q12 6 10 -22Q0 -30 -10 -22z" fill="#${light}"/>
      <rect x="-6" y="-4" width="12" height="20" rx="5" fill="#0b0f14"/>
      <circle cx="0" cy="-27" r="4" fill="#fff3cf"/>
      <rect class="outline" x="-20" y="-52" width="40" height="104" rx="10" fill="none" stroke="#ff6b5e" stroke-width="4"/>
      <g transform="translate(0 40)"><g class="plateg">
        <rect x="-36" y="-12" width="72" height="24" rx="3" fill="#f7f9fa"/>
        <text x="0" y="9" text-anchor="middle" font-family="DIN Alternate, Bahnschrift, Arial Narrow, sans-serif"
          font-size="24" font-weight="600" fill="#14181c">${esc(plate)}</text>
      </g></g>`;
  }

  function isBike(model) {
    return BIKE_MODELS.has(model);
  }

  function carScale(model) {
    return isBike(model) ? 0.5 : 0.44;
  }

  return { pair, esc, isBike, carScale, carSprite, bikeSprite };
})();