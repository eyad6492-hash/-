-- Drawn geofence: a location can now be a circle (point + radius, as before) or a drawn area (rectangle/polygon).
-- Existing locations stay circles and keep working unchanged.
ALTER TABLE location_settings ADD COLUMN shape TEXT NOT NULL DEFAULT 'circle';   -- 'circle' | 'polygon'
ALTER TABLE location_settings ADD COLUMN polygon_json TEXT;                       -- [[lat,lng], ...] corners in order
