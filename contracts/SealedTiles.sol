// SPDX-License-Identifier: BSD-3-Clause-Clear
pragma solidity ^0.8.24;

import {FHE, ebool, euint8} from "@fhevm/solidity/lib/FHE.sol";
import {ZamaEthereumConfig} from "@fhevm/solidity/config/ZamaConfig.sol";

/// @title Sealed Tiles — a two-player hidden-hand duel on the Zama Protocol
/// @author Tran Hoai Phu (github.com/TranHoaiPhu)
/// @notice Each player is dealt five tiles (values 1..16) from onchain FHE randomness. Only the owner of a
///         hand can decrypt it. Over five rounds both players commit one tile; round r is worth r points and the
///         higher tile takes them. Tile values, the tile on the table and running scores stay encrypted, so moving
///         second gives no advantage. When the last round is resolved the scores and both full hands become
///         publicly decryptable; anyone can then submit the KMS decryption proof to settle the game and record
///         the clear deal onchain, so the whole game is verifiable after the fact.
contract SealedTiles is ZamaEthereumConfig {
    /// @notice Tiles dealt to each player.
    uint8 public constant HAND_SIZE = 5;
    /// @notice Rounds per game; round r (1-based) is worth r points.
    uint8 public constant ROUNDS = 5;
    /// @notice Tiles are drawn uniformly from [1, TILE_RANGE].
    uint8 public constant TILE_RANGE = 16;
    /// @notice Inactivity window (seconds) after which a player who already moved can claim a forfeit win.
    uint64 public immutable moveTimeout;

    enum Status {
        None,
        Open, // created, waiting for an opponent
        Active, // hands dealt, rounds in progress
        Revealing, // all rounds played, waiting for the public decryption proof
        Finished, // settled (normal end or forfeit)
        Cancelled // creator cancelled before anyone joined
    }

    /// @notice Round outcome codes stored (encrypted) per round: 0 = tie, 1 = host won, 2 = guest won.
    uint8 public constant OUTCOME_TIE = 0;
    /// @notice Outcome code: the host took the round.
    uint8 public constant OUTCOME_HOST = 1;
    /// @notice Outcome code: the guest took the round.
    uint8 public constant OUTCOME_GUEST = 2;

    struct Game {
        address host; // player 0
        address guest; // player 1 (or the invited address while Open; zero = open to anyone)
        Status status;
        uint8 round; // number of fully resolved rounds (0..5)
        uint8[2] usedMask; // bit i set = slot i already played
        bool[2] committed; // has player p committed a tile for the current round
        uint8[ROUNDS][2] slotPlayed; // public: which slot each player used in each round
        uint64 lastActionAt;
        address winner; // zero with status Finished = tie
        bool forfeit;
        uint8[2] clearScore; // filled in at settlement
        uint8[HAND_SIZE][2] clearHand; // filled in at settlement (verifiable deal)
    }

    struct Secrets {
        euint8[HAND_SIZE][2] hand;
        euint8[2] onTable;
        euint8[2] score;
        euint8[ROUNDS] outcome;
    }

    /// @notice Id of the most recently created game (ids start at 1).
    uint256 public gameCount;
    mapping(uint256 gameId => Game game) private _games;
    mapping(uint256 gameId => Secrets secrets) private _secrets;
    /// @notice Settled (non-tie) wins per address, including forfeit wins.
    mapping(address player => uint256 count) public wins;

    /// @notice A table was opened.
    /// @param gameId New game id
    /// @param host Creator (player 0)
    /// @param invited Only address allowed to join, or zero for an open table
    event GameCreated(uint256 indexed gameId, address indexed host, address indexed invited);
    /// @notice A guest joined and both hands were dealt.
    /// @param gameId Game id
    /// @param guest Joining player (player 1)
    event GameJoined(uint256 indexed gameId, address indexed guest);
    /// @notice The host cancelled an open table.
    /// @param gameId Game id
    event GameCancelled(uint256 indexed gameId);
    /// @notice A player committed an (encrypted) tile.
    /// @param gameId Game id
    /// @param player Committing player
    /// @param round 0-based round index
    /// @param slot Public slot index (0-4); the value stays encrypted
    event TileCommitted(uint256 indexed gameId, address indexed player, uint8 round, uint8 slot);
    /// @notice Both tiles were compared under FHE.
    /// @param gameId Game id
    /// @param round Number of resolved rounds so far (1-5)
    event RoundResolved(uint256 indexed gameId, uint8 round);
    /// @notice The final scores and hands were made publicly decryptable.
    /// @param gameId Game id
    /// @param handles Handles to public-decrypt, in `settle` order
    event RevealRequested(uint256 indexed gameId, bytes32[] handles);
    /// @notice The game ended.
    /// @param gameId Game id
    /// @param winner Winner, or zero on a tie
    /// @param hostScore Clear host score (0 on forfeit)
    /// @param guestScore Clear guest score (0 on forfeit)
    /// @param forfeit True when won by timeout
    event GameSettled(uint256 indexed gameId, address winner, uint8 hostScore, uint8 guestScore, bool forfeit);

    error UnknownGame();
    error BadStatus(Status expected, Status actual);
    error NotInvited();
    error NotAPlayer();
    error CannotPlaySelf();
    error OnlyHost();
    error BadSlot();
    error SlotUsed();
    error AlreadyCommitted();
    error NotTimedOut();
    error NothingToClaim();

    /// @notice Deploy with the forfeit window.
    /// @param moveTimeout_ Inactivity window in seconds
    constructor(uint64 moveTimeout_) {
        moveTimeout = moveTimeout_;
    }

    // ---------------------------------------------------------------- lobby

    /// @notice Open a new table. Pass `invited = address(0)` to let anyone join.
    /// @param invited Address allowed to join, or zero for an open table
    /// @return gameId Id of the new game
    function createGame(address invited) external returns (uint256 gameId) {
        if (invited == msg.sender) revert CannotPlaySelf();
        gameId = ++gameCount;
        Game storage g = _games[gameId];
        g.host = msg.sender;
        g.guest = invited;
        g.status = Status.Open;
        g.lastActionAt = uint64(block.timestamp);
        emit GameCreated(gameId, msg.sender, invited);
    }

    /// @notice Cancel your own table before anyone joins.
    /// @param gameId Game id
    function cancelGame(uint256 gameId) external {
        Game storage g = _game(gameId);
        _expect(g, Status.Open);
        if (msg.sender != g.host) revert OnlyHost();
        g.status = Status.Cancelled;
        emit GameCancelled(gameId);
    }

    /// @notice Join an open table. This deals both hands from encrypted onchain randomness.
    /// @param gameId Game id
    function joinGame(uint256 gameId) external {
        Game storage g = _game(gameId);
        _expect(g, Status.Open);
        if (msg.sender == g.host) revert CannotPlaySelf();
        if (g.guest != address(0) && g.guest != msg.sender) revert NotInvited();
        g.guest = msg.sender;
        g.status = Status.Active;
        g.lastActionAt = uint64(block.timestamp);

        Secrets storage s = _secrets[gameId];
        address[2] memory players = [g.host, msg.sender];
        for (uint8 p = 0; p < 2; ++p) {
            for (uint8 i = 0; i < HAND_SIZE; ++i) {
                // randEuint8(16) is uniform on [0, 15]; shift to [1, 16]. Nobody, not even the
                // contract or a validator, learns the value: only the owner gets decrypt rights.
                euint8 tile = FHE.add(FHE.randEuint8(TILE_RANGE), 1);
                FHE.allowThis(tile);
                FHE.allow(tile, players[p]);
                s.hand[p][i] = tile;
            }
            euint8 zero = FHE.asEuint8(0);
            FHE.allowThis(zero);
            FHE.allow(zero, players[p]);
            s.score[p] = zero;
        }
        emit GameJoined(gameId, msg.sender);
    }

    // ---------------------------------------------------------------- play

    /// @notice Commit the tile in `slot` of your hand for the current round. Only the slot index is public;
    ///         the tile value stays encrypted, so the order in which players commit does not matter.
    /// @param gameId Game id
    /// @param slot Unused slot of your hand (0-4)
    function playTile(uint256 gameId, uint8 slot) external {
        Game storage g = _game(gameId);
        _expect(g, Status.Active);
        uint8 p = _seat(g, msg.sender);
        if (slot >= HAND_SIZE) revert BadSlot();
        if (g.usedMask[p] & (uint8(1) << slot) != 0) revert SlotUsed();
        if (g.committed[p]) revert AlreadyCommitted();

        Secrets storage s = _secrets[gameId];
        g.usedMask[p] |= uint8(1) << slot;
        g.committed[p] = true;
        g.slotPlayed[p][g.round] = slot;
        g.lastActionAt = uint64(block.timestamp);
        s.onTable[p] = s.hand[p][slot];
        emit TileCommitted(gameId, msg.sender, g.round, slot);

        if (g.committed[0] && g.committed[1]) {
            _resolveRound(gameId, g, s);
        }
    }

    function _resolveRound(uint256 gameId, Game storage g, Secrets storage s) private {
        uint8 points = g.round + 1;
        ebool hostWins = FHE.gt(s.onTable[0], s.onTable[1]);
        ebool guestWins = FHE.gt(s.onTable[1], s.onTable[0]);

        euint8 zero = FHE.asEuint8(0);
        euint8 pts = FHE.asEuint8(points);
        euint8 hostScore = FHE.add(s.score[0], FHE.select(hostWins, pts, zero));
        euint8 guestScore = FHE.add(s.score[1], FHE.select(guestWins, pts, zero));
        euint8 outcome = FHE.select(
            hostWins,
            FHE.asEuint8(OUTCOME_HOST),
            FHE.select(guestWins, FHE.asEuint8(OUTCOME_GUEST), FHE.asEuint8(OUTCOME_TIE))
        );

        // Each player may read only their own running score; both may read who took the round.
        FHE.allowThis(hostScore);
        FHE.allow(hostScore, g.host);
        FHE.allowThis(guestScore);
        FHE.allow(guestScore, g.guest);
        FHE.allowThis(outcome);
        FHE.allow(outcome, g.host);
        FHE.allow(outcome, g.guest);

        s.score[0] = hostScore;
        s.score[1] = guestScore;
        s.outcome[g.round] = outcome;
        g.committed[0] = false;
        g.committed[1] = false;
        g.round = points;
        emit RoundResolved(gameId, points);

        if (points == ROUNDS) {
            g.status = Status.Revealing;
            bytes32[] memory handles = _revealHandles(s);
            for (uint256 i = 0; i < handles.length; ++i) {
                FHE.makePubliclyDecryptable(euint8.wrap(handles[i]));
            }
            emit RevealRequested(gameId, handles);
        }
    }

    // ---------------------------------------------------------------- settlement

    /// @notice Handles that must be public-decrypted (in this exact order) to settle a game:
    ///         [hostScore, guestScore, hostHand[0..4], guestHand[0..4]].
    /// @param gameId Game id
    /// @return The 12 ciphertext handles
    function revealHandles(uint256 gameId) external view returns (bytes32[] memory) {
        Game storage g = _game(gameId);
        if (g.status != Status.Revealing && g.status != Status.Finished) revert BadStatus(Status.Revealing, g.status);
        return _revealHandles(_secrets[gameId]);
    }

    /// @notice Settle a game with the KMS public decryption result. Permissionless: the proof is what counts.
    /// @param gameId Game id
    /// @param abiEncodedClearValues `abi.encode` of the 12 clear values, in `revealHandles` order.
    /// @param decryptionProof KMS signatures returned by the relayer's `publicDecrypt`.
    function settle(uint256 gameId, bytes calldata abiEncodedClearValues, bytes calldata decryptionProof) external {
        Game storage g = _game(gameId);
        _expect(g, Status.Revealing);
        FHE.checkSignatures(_revealHandles(_secrets[gameId]), abiEncodedClearValues, decryptionProof);

        uint8[2 + 2 * HAND_SIZE] memory v = abi.decode(abiEncodedClearValues, (uint8[12]));
        g.clearScore[0] = v[0];
        g.clearScore[1] = v[1];
        for (uint8 i = 0; i < HAND_SIZE; ++i) {
            g.clearHand[0][i] = v[2 + i];
            g.clearHand[1][i] = v[2 + HAND_SIZE + i];
        }
        g.status = Status.Finished;
        if (v[0] > v[1]) g.winner = g.host;
        else if (v[1] > v[0]) g.winner = g.guest;
        if (g.winner != address(0)) ++wins[g.winner];
        emit GameSettled(gameId, g.winner, v[0], v[1], false);
    }

    /// @notice If your opponent stalls for `moveTimeout` after you committed this round, take the win.
    /// @param gameId Game id
    function claimTimeout(uint256 gameId) external {
        Game storage g = _game(gameId);
        _expect(g, Status.Active);
        uint8 p = _seat(g, msg.sender);
        if (!g.committed[p] || g.committed[1 - p]) revert NothingToClaim();
        if (block.timestamp <= uint256(g.lastActionAt) + moveTimeout) revert NotTimedOut();
        g.status = Status.Finished;
        g.forfeit = true;
        g.winner = msg.sender;
        ++wins[msg.sender];
        emit GameSettled(gameId, msg.sender, 0, 0, true);
    }

    // ---------------------------------------------------------------- views

    /// @notice Public state of a game.
    /// @param gameId Game id
    /// @return The game record
    function getGame(uint256 gameId) external view returns (Game memory) {
        return _game(gameId);
    }

    /// @notice Encrypted hand handles for `player` (decryptable only by that player until the reveal).
    /// @param gameId Game id
    /// @param player Host or guest
    /// @return Five euint8 handles
    function getHand(uint256 gameId, address player) external view returns (euint8[HAND_SIZE] memory) {
        Game storage g = _game(gameId);
        return _secrets[gameId].hand[_seat(g, player)];
    }

    /// @notice Encrypted running score of `player` (decryptable only by that player until the reveal).
    /// @param gameId Game id
    /// @param player Host or guest
    /// @return euint8 score handle
    function getScore(uint256 gameId, address player) external view returns (euint8) {
        Game storage g = _game(gameId);
        return _secrets[gameId].score[_seat(g, player)];
    }

    /// @notice Encrypted outcome of resolved round `r` (0-based), decryptable by both players.
    /// @param gameId Game id
    /// @param r 0-based round index
    /// @return euint8 handle (0 tie, 1 host, 2 guest)
    function getRoundOutcome(uint256 gameId, uint8 r) external view returns (euint8) {
        _game(gameId);
        return _secrets[gameId].outcome[r];
    }

    // ---------------------------------------------------------------- internals

    function _revealHandles(Secrets storage s) private view returns (bytes32[] memory handles) {
        handles = new bytes32[](2 + 2 * HAND_SIZE);
        handles[0] = FHE.toBytes32(s.score[0]);
        handles[1] = FHE.toBytes32(s.score[1]);
        for (uint8 i = 0; i < HAND_SIZE; ++i) {
            handles[2 + i] = FHE.toBytes32(s.hand[0][i]);
            handles[2 + HAND_SIZE + i] = FHE.toBytes32(s.hand[1][i]);
        }
    }

    function _game(uint256 gameId) private view returns (Game storage g) {
        g = _games[gameId];
        if (g.status == Status.None) revert UnknownGame();
    }

    function _expect(Game storage g, Status s) private view {
        if (g.status != s) revert BadStatus(s, g.status);
    }

    function _seat(Game storage g, address who) private view returns (uint8) {
        if (who == g.host) return 0;
        if (who == g.guest && g.status != Status.Open) return 1;
        revert NotAPlayer();
    }
}
