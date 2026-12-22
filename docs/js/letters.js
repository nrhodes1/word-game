// Tile values (as in Scrabble), the letter mix and the power squares.
export const VALUES = { A: 1, B: 3, C: 3, D: 2, E: 1, F: 4, G: 2, H: 4, I: 1, J: 8, K: 5, L: 1, M: 3, N: 1, O: 1, P: 3, Q: 10, R: 1, S: 1, T: 1, U: 1, V: 4, W: 4, X: 8, Y: 4, Z: 10 };

// How often each letter turns up. No Q: it's almost never playable.
export const WEIGHTS = { A: 9, B: 2, C: 3, D: 4, E: 12, F: 2, G: 3, H: 3, I: 8, J: 1, K: 2, L: 4, M: 3, N: 6, O: 8, P: 3, R: 6, S: 6, T: 7, U: 4, V: 1, W: 2, X: 1, Y: 2, Z: 1 };

export const PICKPOCKET = 10;
// weight = how often it turns up
export const POWERS = {
  double: { name: 'Double', does: 'doubles the tile points', weight: 4 },
  bomb: { name: 'Bomb', does: 'takes tiles within 2 squares', weight: 3 },
  shield: { name: 'Shield', does: "this word can't be stolen", weight: 3 },
  freeze: { name: 'Snowflake', does: 'freezes the top rival for 7 seconds', weight: 2 },
  thief: { name: 'Pickpocket', does: `takes up to ${PICKPOCKET} points from the top rival`, weight: 2 },
};

// Neutral words that start the board off.
export const STARTERS = ['PLANT', 'RIVER', 'STONE', 'CLOUD', 'TABLE', 'PAPER', 'LIGHT', 'WINDOW', 'GARDEN', 'BREAD', 'MARKET', 'CHAIR', 'HOUSE', 'ROAD', 'SILVER', 'TRAIN'];
