declare module '*.css';

declare module '*.mp4' {
  const url: string;
  export default url;
}

declare const __COMMUNITY__: boolean;
declare const __DEPLOY_URL__: string;
declare const __STORE_LINKS__: { chrome: string; firefox: string; safari: string };

declare const __SITE_ORIGIN__: string;
declare const __PAIR_LOOPBACK__: boolean;
