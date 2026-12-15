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
    '0x7653C348F851caDB68b850016B96184C3f8128e5': 'Ksarovar Faucet',
    '0xb69aB0183b8B8f78D4766Bdf2DFAb33b88e1664d': 'Faucet server (devnet dev account)',
  },
};
