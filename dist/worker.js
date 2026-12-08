import { enhance, blendFrames } from './engine.js';
self.onmessage = ({ data: { id, type, image, settings, neighbors } }) => {
  try {
    const result = type === 'blend' ? blendFrames(image, neighbors) : enhance(image, settings);
    self.postMessage({ id, result }, [result.data.buffer]);
  } catch (error) { self.postMessage({ id, error: error.message }); }
};
