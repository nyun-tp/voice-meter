// Posts the first channel to the page in batches of 512 samples.
const BATCH = 512;

class Capture extends AudioWorkletProcessor {
  batch = new Float32Array(BATCH);
  filled = 0;

  process(inputs) {
    for (const sample of inputs[0][0] ?? []) {
      this.batch[this.filled++] = sample;
      if (this.filled === BATCH) {
        this.port.postMessage(this.batch, [this.batch.buffer]);
        this.batch = new Float32Array(BATCH);
        this.filled = 0;
      }
    }
    return true;
  }
}

registerProcessor('capture', Capture);
