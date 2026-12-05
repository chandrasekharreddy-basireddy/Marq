// Minimal flat config: `npm run lint` has never been runnable because no config
// existed. Next's own rules plus the React hooks rules cover what this codebase
// actually uses.
import next from "eslint-config-next";

export default [
  ...next,
  {
    ignores: [".next/**", "node_modules/**", "public/**"],
  },
];
