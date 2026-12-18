import { test } from "node:test";
import assert from "node:assert/strict";
import { guessCategory } from "../lib/categoryGuess.ts";

const fija = (id) => ({ kind: "fija", categoryId: id });

test("tablets e iPads", () => {
  assert.deepEqual(guessCategory("iPad Apple 10.ª generación 256GB"), fija("tablet"));
  assert.deepEqual(guessCategory("iPad de 11 pulgadas (A16)"), fija("tablet"));
  assert.deepEqual(guessCategory("Apple iPad Pro 13\" M4"), fija("tablet"));
  assert.deepEqual(guessCategory("Samsung Galaxy Tab S9 FE"), fija("tablet"));
  assert.deepEqual(guessCategory("Tablet Android 10 pulgadas"), fija("tablet"));
});

test("laptops, audífonos y smartwatch", () => {
  assert.deepEqual(guessCategory("MacBook Air M3 13"), fija("laptop"));
  assert.deepEqual(guessCategory("Laptop HP 15.6"), fija("laptop"));
  assert.deepEqual(guessCategory("AirPods Pro 2"), fija("audifonos"));
  assert.deepEqual(guessCategory("Audífonos Sony WH-1000XM5"), fija("audifonos"));
  assert.deepEqual(guessCategory("Apple Watch Series 10 46mm"), fija("smartwatch"));
  assert.deepEqual(guessCategory("Samsung Galaxy Watch 7"), fija("smartwatch"));
});

test("celulares: se pregunta, no se adivina", () => {
  assert.deepEqual(guessCategory("iPhone 16 Pro Max 256GB"), { kind: "celular" });
  assert.deepEqual(guessCategory("Samsung Galaxy S24 Ultra"), { kind: "celular" });
  assert.deepEqual(guessCategory("Celular Motorola Moto G84"), { kind: "celular" });
});

test("accesorios y otros productos siguen por peso", () => {
  assert.equal(guessCategory("BMOUO Funda para niños iPad 11ª generación (A16)"), null);
  assert.equal(guessCategory("Cargador para MacBook 67W"), null);
  assert.equal(guessCategory("Correa para Apple Watch 45mm"), null);
  assert.equal(guessCategory("Case iPhone 16 MagSafe"), null);
  assert.equal(guessCategory("Apple Pencil Pro"), null);
  assert.equal(guessCategory("Dron RC AiJH E99 con cámara HD y WiFi"), null);
  assert.equal(guessCategory("Nike Air Max 270"), null);
  assert.equal(guessCategory("Tissot PRX Powermatic 80"), null);
  assert.equal(guessCategory(""), null);
});
