import { describe, expect, it } from 'vitest';
import { deflateSync, strToU8 } from 'fflate';
import { findToken, TOKEN_ALLOWLIST } from '../src/tokens';
import { verifyScannedText } from '../src/readout';

const MAINNET = '0x534e5f4d41494e';
const SEPOLIA = '0x534e5f5345504f4c4941';

// decimals() checked against each deployed contract on both networks on 2026-12-02.
const tokenFixtures = [
  [MAINNET, '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', 'STRK', 18],
  [MAINNET, '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7', 'ETH', 18],
  [MAINNET, '0x068f5c6a61780768455de69077e07e89787839bf8166decfbf92b645209c0fb8', 'USDT', 6],
  [MAINNET, '0x03fe2b97c1fd336e750087d68b9b867997fd64a2661ff3ca5a7c771641e8e7ac', 'WBTC', 8],
  [MAINNET, '0x053c91253bc9682c04929ca02ed00b3e423f6710d2ee7e0d5ebb06f3ecf368a8', 'USDC', 6],
  [MAINNET, '0x033068f6539f8e6e6b131e6b2b814e6c34a5224bc66947c47dab9dfee93b35fb', 'USDC', 6],
  [SEPOLIA, '0x04718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d', 'STRK', 18],
  [SEPOLIA, '0x049d36570d4e46f48e99674bd3fcc84644ddd6b96f7c741b1562b82f9e004dc7', 'ETH', 18],
  [SEPOLIA, '0x02ab8758891e84b968ff11361789070c6b1af2df618d6d2f4a78b0757573c6eb', 'USDT', 6],
  [SEPOLIA, '0x00452bd5c0512a61df7c7be8cfea5e4f893cb40e126bdc40aee6054db955129e', 'WBTC', 8],
  [SEPOLIA, '0x053b40a647cedfca6ca84f542a0fe36736031905a9639a7f19a3c1e66bfd5080', 'USDC', 6],
  [SEPOLIA, '0x0512feac6339ff7889822cb5aa2a86c848e9d392bb0e3e237c008674feed8343', 'USDC', 6],
] as const;

describe('bundled token identities', () => {
  it.each(tokenFixtures)('recognises the verified %s contract %s as %s with %i decimals', (chainId, address, symbol, decimals) => {
    expect(findToken(chainId, address)).toMatchObject({ symbol, decimals });
    expect(findToken(chainId, `0x${BigInt(address).toString(16)}`)).toMatchObject({ symbol, decimals });
  });

  it.each(tokenFixtures)('shows the smallest unit of %s %s exactly as %s', (chainId, address, symbol, decimals) => {
    const wire = {
      v: '0x1', k: 'invokeV3', a: '0x123', ch: chainId, n: '0x0',
      c: ['0x1', address, '0x83afd3f4caedc6eebf44246fe54e38c95e3179a5ec9ea81740eca5b482d12e', '0x3', '0x1234', '0x1', '0x0'],
      r: [['0x0', '0x0'], ['0x0', '0x0'], ['0x0', '0x0']], t: '0x0', tv: '0x3',
      nd: '0x0', fd: '0x0', pm: [], ad: [], pf: [],
    };
    const code = `XVAG:${Buffer.from(deflateSync(strToU8(JSON.stringify(wire)))).toString('base64')}`;
    const { readout } = verifyScannedText(code);
    const smallestUnit = { 6: '0.000001', 8: '0.00000001', 18: '0.000000000000000001' }[decimals];
    expect(readout.calls[0].fields).toContainEqual({ label: 'Amount', value: `${smallestUnit} ${symbol}` });
    expect(readout.fields).toContainEqual({ label: 'Maximum fee', value: '0 STRK' });
  });

  it('covers exactly the reviewed contracts, including both USDC variants on each network', () => {
    expect(TOKEN_ALLOWLIST).toHaveLength(12);
    for (const chainId of [MAINNET, SEPOLIA]) {
      expect(TOKEN_ALLOWLIST.filter((token) => token.chainId === chainId && token.symbol === 'USDC')).toHaveLength(2);
    }
  });

  it.each(tokenFixtures.filter(([, , symbol]) => symbol !== 'STRK' && symbol !== 'ETH'))(
    'does not identify another network contract as a known token: %s %s', (chainId, address) => {
      expect(findToken(chainId === MAINNET ? SEPOLIA : MAINNET, address)).toBeUndefined();
    },
  );

  it('leaves unknown contracts, unsupported networks and invalid identifiers unknown', () => {
    expect(findToken(MAINNET, '0x1234')).toBeUndefined();
    expect(findToken('0x1', tokenFixtures[0][1])).toBeUndefined();
    for (const address of ['', 'STRK', '-1', 'constructor', '__proto__']) {
      expect(findToken(MAINNET, address)).toBeUndefined();
    }
  });
});
