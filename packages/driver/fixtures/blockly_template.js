join("auto_001?abc12345", "player");
while (!false) {
  highlightBlock('block1');
  map_info = get_ready();
  if (map_info[1] != 2) {
    map_info = move_player("top");
  } else {
    map_info = move_player("right");
  }
}
