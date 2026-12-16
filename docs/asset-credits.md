# Asset and software credits

The [MIT license](../LICENSE) covers WatchSesh's own code. These assets and dependencies have separate terms.

| Asset                                                 | Credit and terms                                                                                                                                                                                                                                         |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Film, poster, and film frames in the demo screenshots | _Tears of Steel_, © Blender Foundation, is used under [CC BY 3.0](https://creativecommons.org/licenses/by/3.0/). WatchSesh trimmed and resized an excerpt, removed its audio, and uses still frames from it. [Original film](https://mango.blender.org/) |
| Allo                                                  | Josh Puckett and the Inter Project Authors. The bundled Allo font and its applicable copyrights are covered by the [SIL Open Font License](../apps/extension/public/fonts/OFL.txt). [Allo source](https://github.com/joshpuckett/allo)                   |
| JetBrains Mono                                        | The JetBrains Mono Project Authors. The website bundles a font subset under the [SIL Open Font License](../apps/web/public/fonts/OFL.txt). [JetBrains Mono source](https://github.com/JetBrains/JetBrainsMono)                                           |
| Demo participants                                     | The four profile photos depict fictional, AI-generated participants.                                                                                                                                                                                     |
| Browser and streaming-service marks                   | Chrome and YouTube are Google marks, Firefox is a Mozilla mark, Safari is an Apple mark, and Netflix is a Netflix mark. The site and extension use these marks to identify browsers and services. Their owners retain their rights.                      |

### Bundled software

The website serves `/THIRD-PARTY-LICENSES.txt`. Every extension build also contains `THIRD-PARTY-LICENSES.txt`. Each notice is generated from that build's compiled modules. A release includes only the dependencies found in that output, including framework helpers and the applicable Lucide and Feather icon licenses.

Most notices come directly from installed packages. For these versions, the package publisher omitted the license file from the npm archive. WatchSesh keeps an offline copy of the upstream text.

| Package                      | Upstream notice                                                                                                                                                                                                                           |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| WXT 0.21.5                   | [WXT release](https://github.com/wxt-dev/wxt/blob/f04974ce8f1152b158a599321ef66999f526e5f9/LICENSE)                                                                                                                                       |
| WXT browser 0.1.43 and 0.2.9 | [0.1.43 source](https://github.com/wxt-dev/wxt/blob/4cbcf282f7b27622e889709d674c893581304c7d/LICENSE) and [0.2.9 source](https://github.com/wxt-dev/wxt/blob/01c2bde0fdfbe851d6a53a2685442d80cb6a8700/LICENSE) carry the same WXT notice. |
| Webext Core messaging 3.0.2  | [Webext Core release](https://github.com/aklinker1/webext-core/blob/889722930e8d2e385befd810f3827eb765c1d26a/LICENSE)                                                                                                                     |
| PartyServer 0.5.10           | [PartyKit release](https://github.com/cloudflare/partykit/blob/53f0c6819bd534d80152c6a1b324cd17c9ab4e6d/LICENSE)                                                                                                                          |
| PartyTracks 0.0.56           | [PartyKit release](https://github.com/cloudflare/partykit/blob/7ba9997a0a3a4c133e1bcd0fc3c6a1782bb2613a/LICENSE)                                                                                                                          |

The extension bundles Mozilla's webextension-polyfill 0.12.0 under MPL 2.0. Its unmodified source is available at the revision corresponding to the npm package. [Mozilla source](https://github.com/mozilla/webextension-polyfill/tree/1649d84ad93c6ebb7225a3db44e96c33e6bbb4a7)
