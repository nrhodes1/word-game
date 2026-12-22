// Servers that help phones on different networks find each other.
//
// STUN servers tell a phone its public address, which is enough for most pairs
// of networks. Where a network blocks direct connections, common on mobile data,
// a TURN server has to pass the messages along.
//
// This file is public, so the login below is made only for this game and is on
// a free plan (metered.ca). To replace it, make a new credential there.
const RELAYS = [{
  urls: ['turn:standard.relay.metered.ca:80', 'turn:standard.relay.metered.ca:80?transport=tcp', 'turns:standard.relay.metered.ca:443?transport=tcp'],
  username: '91e1b17c30d432523ae23797',
  credential: 'b7KUL7vIAA1uUhC0',
}];

export const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] },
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
