// Side-effect only: patches the Zod prototype with `.openapi()`. Must be
// imported before any module calls `.openapi()` on a schema — imported
// first thing in app.ts to guarantee that ordering regardless of what else
// gets imported afterward.
import { z } from 'zod';
import { extendZodWithOpenApi } from '@asteasolutions/zod-to-openapi';

extendZodWithOpenApi(z);
