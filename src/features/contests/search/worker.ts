import { createHost } from './host';
import type { FromEngine, ToEngine } from './protocol';

const post = (message: FromEngine) => self.postMessage(message);
const receive = createHost(post);
self.onmessage = ({ data }: MessageEvent<ToEngine>) => receive(data);
post({ type: 'ready' });
