create table if not exists drop_art (
  slug text not null,
  token_id integer not null,
  mime text not null,
  b64 text not null,
  secret text not null,
  title text not null default '',
  symbol text not null default '',
  primary key (slug, token_id)
);
