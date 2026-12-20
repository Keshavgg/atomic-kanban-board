// Local API server for `npm run dev`. Data is saved to data/atomicflow.sqlite.
import { createApp } from "./app.js";

const port = Number(process.env.PORT || 3001);
createApp().listen(port, () => console.log(`AtomicFlow API on http://localhost:${port}`));
