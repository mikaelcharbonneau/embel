/** Plants the farm away from the page's own thread: it takes a third of a second or more. */
import { buildField, type FieldOptions } from "./field";

const worker = self as unknown as {
  onmessage: (event: MessageEvent<FieldOptions>) => void;
  postMessage: (message: unknown, transfer: Transferable[]) => void;
};

worker.onmessage = ({ data }) => {
  const field = buildField(data);
  worker.postMessage(field, [field.squares, field.ground, field.triangles.buffer]);
};
