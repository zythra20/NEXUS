export default [
  {
    ignores: ["**/dist/**", "**/node_modules/**"],
  },
  {
    files: ["packages/**/*.ts"],
    rules: {
      "no-unused-vars": "error",
      "no-console": "warn",
    },
  },
];
