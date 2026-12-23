# Frontend Agent Guide

This guide is for AI agents and developers working in the `frontend/` dashboard of Countly Server.

## Essentials
- **Tech:** Vue 2, Element UI
- **Build assets:** `npx grunt dist-all`
- **Start dashboard:** `node frontend/express/app.js` (port 6001, needs MongoDB and the API)

## Conventions
- Use PascalCase for component names
- Use `@event` and `:prop` syntax
- Add `data-test-id` for testable elements
- See [Vue.js Guidelines](../docs/VUEJS_GUIDELINES.md)

## UI Testing
- See [UI Testing Guide](../docs/UI_TESTING.md)
