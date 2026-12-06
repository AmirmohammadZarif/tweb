// The CommonJS build of janus-gateway: its ES build keeps a UMD wrapper that
// Vite's pre-bundler reads as CommonJS, leaving the default export undefined
// (the CRM's resources/js/pbx-phone.js hit the same thing). Typed from the
// package's own declarations.
declare module 'janus-gateway/npm/src/janus.js' {
  import Janus from 'janus-gateway';
  export default Janus;
}
