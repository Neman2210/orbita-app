import * as z from 'zod';

// CSP запрещает eval: без этой настройки zod пробует `new Function` и пишет нарушение в консоль.
z.config({ jitless: true });

export { z };
