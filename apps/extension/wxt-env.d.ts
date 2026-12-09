/// <reference types="wxt" />

/** The website this build belongs to, e.g. https://watchsesh.com; rooms live on the same host. */
declare const __SITE_ORIGIN__: string;
/** Set only in dedicated local browser tests of the universal extension. */
declare const __PAIR_LOOPBACK__: boolean;

/** The commit this build came from, compared with the site's latest build. */
declare const __BUILD__: import('@watchsesh/shared').BuildStamp;
