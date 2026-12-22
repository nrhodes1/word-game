// Servers that help phones on different networks find each other.
//
// STUN servers tell a phone its public address, which is enough for most pairs
// of networks. Where a network blocks direct connections, common on mobile data,
// a TURN server has to pass the messages along.
//
// To add your own TURN server, put it in RELAYS, for example:
//   { urls: ['turn:example.com:80', 'turns:example.com:443?transport=tcp'], username: '...', credential: '...' }
// This file is public, so only use a login made for this game with a usage limit.
const RELAYS = [];

export const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
  // PeerJS's free relay. No promises about it being up.
  { urls: ['turn:eu-0.turn.peerjs.com:3478', 'turn:us-0.turn.peerjs.com:3478'], username: 'peerjs', credential: 'peerjsp' },
  ...RELAYS,
];

// 'direct' or 'relay' for an open connection.
export async function routeOf(pc) {
  const stats = await pc.getStats(), all = [...stats.values()];
  const used = all.find((s) => s.type === 'transport' && s.selectedCandidatePairId);
  const pair = used ? stats.get(used.selectedCandidatePairId) : all.find((s) => s.type === 'candidate-pair' && s.nominated && s.state === 'succeeded');
  if (!pair) return 'unknown';
  return [pair.localCandidateId, pair.remoteCandidateId].some((id) => stats.get(id)?.candidateType === 'relay') ? 'relay' : 'direct';
}
