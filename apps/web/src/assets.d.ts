declare module '*.css';

declare const __STORE_LINKS__: { chrome: string; firefox: string; safari: string };

declare const __PAIR_LOOPBACK__: boolean;

declare const __RAILWAY__: boolean;
declare const __STATIC_SITE__: boolean;
declare const __HOSTED_ANALYTICS__: boolean;
declare module '*.svg?url' {
  const url: string;
  export default url;
}
