-- The workspace AI provider setup is a CiteSeal Cloud feature, served by CiteSeal Cloud's own routes
-- and tables. Migration 004, which created those tables here for a short while, is gone; a server
-- that ran it drops them. Nothing in them was readable by the server, and no app relied on them yet.
DROP TABLE IF EXISTS workspace_provider_offer_keys;
DROP TABLE IF EXISTS workspace_provider_offers;
DROP TABLE IF EXISTS workspace_provider_keys;
DROP TABLE IF EXISTS workspace_provider;
