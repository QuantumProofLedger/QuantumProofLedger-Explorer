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
    '0x461693f945011aF6C1DE192e19B1CD7cACcd2061': 'Ksarovar Faucet',
    '0x78a7F04e5506cf1C54eef52aBB8e209209B22E86': 'Faucet server',
  },
};
