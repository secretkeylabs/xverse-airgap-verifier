import eth from './icons/eth.svg';
import strk from './icons/strk.svg';
import usdc from './icons/usdc.svg';
import usdt from './icons/usdt.svg';
import type { TokenMetadata } from './tokens';

/** Bundled token logos; a missing entry falls back to a lettered badge. */
export const TOKEN_ICONS: Partial<Record<TokenMetadata['symbol'], string>> = {
  STRK: strk,
  ETH: eth,
  USDC: usdc,
  'USDC.e': usdc,
  USDT: usdt,
};
