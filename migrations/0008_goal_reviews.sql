-- v1.7 — additive only. Client advertising goal + goal-based reviews (reports).
ALTER TABLE clients ADD COLUMN ad_goal TEXT;      -- views | whatsapp | sales | leads | engagement | other (NULL = not set)
ALTER TABLE reports ADD COLUMN goal TEXT;         -- goal used for THIS review (may differ from the client's goal)
ALTER TABLE reports ADD COLUMN metrics TEXT;      -- JSON [{key,label,unit,value,auto}] — exactly what the review used
ALTER TABLE reports ADD COLUMN analysis TEXT;     -- JSON {highlights,strengths,improvements,recommendations} (edited text)
