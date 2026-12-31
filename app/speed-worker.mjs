import { speedUp } from "./speed.mjs";
self.onmessage = ({ data }) => {
  try {
    const blob = speedUp(data.left, data.right, data.rate, (percent) =>
      self.postMessage({ percent }),
    );
    self.postMessage({ blob });
  } catch {
    self.postMessage({ failed: true });
  }
};
