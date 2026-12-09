import sequelize from '../config/database.js';
import { markRoomAvailable, markRoomUnavailable } from '../services/roomAvailability.js';

/**
 * POST /rooms/:id/availability
 * body: { availability: 'unavailable' | 'available', reason, expected_available_on, occupant_handling: 'move' | 'keep', dry_run }
 * `resolveHostelId(req)` scopes the room: a warden's hostel, or null for admins (any hostel).
 */
export function createRoomAvailabilityHandler(resolveHostelId) {
  return async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
      const hostelId = resolveHostelId(req);
      if (hostelId === undefined) throw Object.assign(new Error('Hostel binding missing.'), { status: 400 });
      const target = req.body?.availability;
      const actorId = req.user?.userId || null;
      let result;
      if (target === 'unavailable') {
        result = await markRoomUnavailable({
          roomId: req.params.id,
          hostelId,
          reason: req.body?.reason,
          expectedAvailableOn: req.body?.expected_available_on ?? null,
          occupantHandling: req.body?.occupant_handling ?? null,
          dryRun: Boolean(req.body?.dry_run),
          actorId,
          transaction,
        });
      } else if (target === 'available') {
        if (req.body?.dry_run) throw Object.assign(new Error('Preview is only needed when marking a room unavailable.'), { status: 400 });
        result = await markRoomAvailable({ roomId: req.params.id, hostelId, actorId, transaction });
      } else {
        throw Object.assign(new Error('Availability must be "available" or "unavailable".'), { status: 400 });
      }

      // A preview runs the real change so it is exact, then discards it.
      if (result.dryRun) {
        await transaction.rollback();
        return res.json({ success: true, data: result });
      }
      await transaction.commit();
      const room = result.room.room_number;
      const message = target === 'available'
        ? `Room ${room} is available again.`
        : `Room ${room} is now unavailable.${result.moves?.length ? ` Moved ${result.moves.length} occupant(s).` : ''}${result.handling === 'keep' ? ' Current occupants stay; no new allotments.' : ''}`;
      res.json({ success: true, data: result, message });
    } catch (error) {
      if (!transaction.finished) await transaction.rollback();
      if (!error.status) console.error('roomAvailability Error:', error);
      res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Could not change room availability.' });
    }
  };
}
