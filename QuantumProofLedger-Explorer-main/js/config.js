/* Explorer settings. Edit these defaults, or change the node from the
 * Settings button in the page (saved in this browser only). */
window.KSR_CONFIG = {
  // JSON-RPC of any Ksarovar node (it must allow CORS for this page's origin)
  RPC_URL: 'http://127.0.0.1:8545',
  // WebSocket of the node, for live blocks ('' = poll the HTTP RPC instead)
  WS_URL: 'ws://127.0.0.1:8546',
  // Display
  NETWORK_NAME: 'Ksarovar',
  SYMBOL: 'KSR',
  // How many recent blocks the address page scans per click (there is no indexer)
  ADDRESS_SCAN_BLOCKS: 1000,
  // Your own names for addresses (lower or mixed case), shown next to them
  LABELS: {
    '0xE8eF9529921d4d7CcD079E8b3C9b6349c379A1bD': 'Ksarovar Faucet',
    '0x31E24768c002ecBe60beA4b4CDBaC75E09b97Ad0': 'Faucet server',
    '0xD1A05E986687749be0562FAb6B84B32Cc86e48c4': 'Devnet dev account',
  },
};
