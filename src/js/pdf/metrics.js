// Character widths of the two standard PDF fonts we use (Helvetica and Helvetica-Bold), in 1/1000 of the font size,
// for the printable ASCII range. They let the invoice align and wrap text without embedding a font. Accented letters
// are measured like their base letter, anything unknown like a digit.

const REGULAR = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space ! " # $ % & ' ( ) * + , - . /
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, // 0-9 : ; < = > ?
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, // @ A-O
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, // P-Z [ \ ] ^ _
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, // ` a-o
  556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, // p-z { | } ~
];

const BOLD = [
  278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
  975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778,
  667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611,
  611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584,
];

/** Width of one character in 1/1000 em. */
function charWidth(char, bold) {
  const table = bold ? BOLD : REGULAR;
  const code = char.charCodeAt(0);
  if (code >= 32 && code <= 126) return table[code - 32];
  if (code === 0xa0) return table[0];
  const base = char.normalize('NFD')[0];
  const baseCode = base.charCodeAt(0);
  if (baseCode >= 32 && baseCode <= 126) return table[baseCode - 32];
  return 556; // euro sign, dashes, quotes and the rest: close enough to a digit
}

/** Width of a text in points at a font size. */
export function textWidth(text, size, bold = false) {
  let units = 0;
  for (const char of String(text)) units += charWidth(char, bold);
  return (units * size) / 1000;
}
