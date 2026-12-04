// Run: node tests/test_selection_move_preserves_layer.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const source = fs.readFileSync(path.join(__dirname, "../ui/main.js"), "utf8");
const start = source.indexOf("function moveActivePixels(dx, dy) {");
const end = source.indexOf("function movePointerCell", start);
assert.ok(start >= 0 && end > start);

function makeCanvas(width, height) {
  const pixels = new Map();
  const image = {width, height, pixels};
  const context = {
    globalCompositeOperation: "source-over",
    getImageData(x, y, w, h) {
      const data = new Uint8ClampedArray(w * h * 4);
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const value = pixels.get(`${x + col},${y + row}`);
          if (value) data[(row * w + col) * 4 + 3] = value;
        }
      }
      return {data};
    },
    putImageData(imageData, x, y) {
      for (let row = 0; row < imageData.height; row++) {
        for (let col = 0; col < imageData.width; col++) {
          const value = imageData.data[(row * imageData.width + col) * 4 + 3];
          if (value) pixels.set(`${x + col},${y + row}`, value);
        }
      }
    },
    clearRect(x, y, w, h) {
      for (let row = y; row < y + h; row++) {
        for (let col = x; col < x + w; col++) pixels.delete(`${col},${row}`);
      }
    },
    save() {}, restore() {},
    drawImage(image, ...args) {
      const [sx, sy, sw, sh, dx, dy] = args.length === 8
        ? args : [0, 0, image.width, image.height, args[0], args[1]];
      for (let row = 0; row < sh; row++) {
        for (let col = 0; col < sw; col++) {
          const value = image.pixels.get(`${sx + col},${sy + row}`);
          const target = `${dx + col},${dy + row}`;
          if (context.globalCompositeOperation === "destination-out") {
            if (value) pixels.delete(target);
          } else if (value) {
            pixels.set(target, value);
          }
        }
      }
    }
  };
  image.getContext = () => context;
  return image;
}

const logical = {width: 4, height: 4};
const layerCanvas = makeCanvas(12, 12);
layerCanvas.pixels.set("6,6", 255); // selected pixel
layerCanvas.pixels.set("5,6", 255); // unrelated neighbour
layerCanvas.pixels.set("7,6", 120); // pixel covered during the first step
layerCanvas.pixels.set("6,7", 80); // unselected pixel inside selection bounds
layerCanvas.pixels.set("7,7", 90); // unselected pixel inside selection bounds
layerCanvas.pixels.set("8,8", 255); // unrelated far pixel
const layer = {canvas: layerCanvas};
const selectionMask = new Uint8Array(144);
selectionMask[(2 + 4) * 12 + 2 + 4] = 1;

const scope = {
  canvas: logical,
  selectedLayer: layer,
  selectionMask,
  selectionBounds: {left: 2, top: 2, right: 3, bottom: 3},
  selectionMove: null,
  document: {createElement: () => makeCanvas(0, 0)},
  ImageData: class { constructor(data, width, height) { Object.assign(this, {data, width, height}); } },
  drawSelectionOutline() {}, redraw() {}, scheduleSave() {},
  strokeHistory: null
};
vm.createContext(scope);
vm.runInContext(source.slice(source.indexOf("let selectionMove = null;"), end), scope);
scope.moveActivePixels(1, 0);
scope.moveActivePixels(1, 0);

assert.equal(layerCanvas.pixels.get("5,6"), 255);
assert.equal(layerCanvas.pixels.get("7,6"), 120);
assert.equal(layerCanvas.pixels.get("6,7"), 80);
assert.equal(layerCanvas.pixels.get("7,7"), 90);
assert.equal(layerCanvas.pixels.get("8,8"), 255);
assert.equal(layerCanvas.pixels.get("6,6"), undefined);
assert.equal(layerCanvas.pixels.get("8,6"), 255);
scope.moveActivePixels(-2, 0);
assert.equal(layerCanvas.pixels.get("6,6"), 255);
assert.equal(layerCanvas.pixels.get("7,6"), 120);
assert.equal(layerCanvas.pixels.get("6,7"), 80);
assert.equal(layerCanvas.pixels.get("7,7"), 90);
assert.equal(layerCanvas.pixels.get("8,6"), undefined);
console.log("PASS: moving a selection preserves unrelated pixels on the same layer");