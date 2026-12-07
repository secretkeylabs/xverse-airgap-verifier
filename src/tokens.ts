import { AIR_GAP_CHAIN_IDS, type AirGapChainId } from './airgap';

export type TokenMetadata = Readonly<{
  chainId: AirGapChainId;
  contractAddress: string;
  symbol: 'STRK' | 'ETH' | 'USDT' | 'WBTC' | 'USDC' | 'USDC.e';
  decimals: number;
}>;

const { SN_MAIN: MAINNET, SN_SEPOLIA: SEPOLIA } = AIR_GAP_CHAIN_IDS;

// Starkgate deployments: https://github.com/starknet-io/starknet-addresses/tree/master/bridged_tokens
// Native USDC: https://developers.circle.com/stablecoins/usdc-contract-addresses
// Core constants and AVNU's product token metadata seed this list; decimals() verified on 2026-12-02.
export const TOKEN_ALLOWLIST: readonly TokenMetadata[] = Object.freeze(([
  { chainId: MAINNET, contractAddress: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', symbol: 'STRK', decimals: 18 },
  { chainId: MAINNET, contractAddress: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7', symbol: 'ETH', decimals: 18 },
  { chainId: MAINNET, contractAddress: '0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8', symbol: 'USDT', decimals: 6 },
  { chainId: MAINNET, contractAddress: '0x03fe2b97c1fd336e750087d68b9b867997fd64a2661ff3ca5a7c771641e8e7ac', symbol: 'WBTC', decimals: 8 },
  { chainId: MAINNET, contractAddress: '0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8', symbol: 'USDC.e', decimals: 6 },
  { chainId: MAINNET, contractAddress: '0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb', symbol: 'USDC', decimals: 6 },
  { chainId: SEPOLIA, contractAddress: '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', symbol: 'STRK', decimals: 18 },
  { chainId: SEPOLIA, contractAddress: '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7', symbol: 'ETH', decimals: 18 },
  { chainId: SEPOLIA, contractAddress: '0x02ab8758891e84b968ff11361789070c6b1af2df618d6d2f4a78b0757573c6eb', symbol: 'USDT', decimals: 6 },
  { chainId: SEPOLIA, contractAddress: '0x00452bd5c0512a61df7c7be8cfea5e4f893cb40e126bdc40aee6054db955129e', symbol: 'WBTC', decimals: 8 },
  { chainId: SEPOLIA, contractAddress: '0x053b40a647cedfca6ca84f542a0fe36736031905a9639a7f19a3c1e66bfd5080', symbol: 'USDC.e', decimals: 6 },
  { chainId: SEPOLIA, contractAddress: '0x0512feac6339ff7889822cb5aa2a86c848e9d392bb0e3e237c008674feed8343', symbol: 'USDC', decimals: 6 },
] satisfies TokenMetadata[]).map((token) => Object.freeze(token)));

export function findToken(chainId: string, contractAddress: string): TokenMetadata | undefined {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(contractAddress)) return undefined;
  const address = BigInt(contractAddress);
  return TOKEN_ALLOWLIST.find((token) => token.chainId === chainId && BigInt(token.contractAddress) === address);
}
