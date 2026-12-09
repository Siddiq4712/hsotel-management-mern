import sequelize from '../config/database.js';
import { HostelRoom, RoomAllotment, User } from '../models/index.js';
import { setRoomCategories } from '../services/roomAllotment.js';

/** POST /rooms/bulk-category  body: { room_ids: number[], room_category: 'student' | 'staff' } */
export function createRoomCategoryHandler(resolveHostelId) {
  return async (req, res) => {
    const transaction = await sequelize.transaction();
    try {
      const hostelId = resolveHostelId(req);
      if (hostelId === undefined) throw Object.assign(new Error('Hostel binding missing.'), { status: 400 });
      const result = await setRoomCategories({
        roomIds: req.body?.room_ids, value: req.body?.room_category, hostelId,
        models: { HostelRoom, RoomAllotment, User }, transaction,
      });
      await transaction.commit();
      const label = result.value === 'staff' ? 'staff' : 'student';
      const parts = [`${result.changed.length} room(s) set to ${label}.`];
      if (result.unchanged.length) parts.push(`${result.unchanged.length} already ${label}.`);
      if (result.skipped.length) parts.push(`${result.skipped.length} skipped.`);
      res.json({ success: true, data: result, message: parts.join(' ') });
    } catch (error) {
      if (!transaction.finished) await transaction.rollback();
      if (!error.status) console.error('roomCategory Error:', error);
      res.status(error.status || 500).json({ success: false, message: error.status ? error.message : 'Could not change room categories.' });
    }
  };
}
