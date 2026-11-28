// Blockly の「ランダム移動」「look」「search」「put_wall」ブロックから生成される形 (Blockly CHaser の generators-js.ts と同じ)
join("auto_001?abc12345", "random");
while (!false) {
  map_info = get_ready();
  look_info = look("right");
  map_info = get_ready();
  search_info = search("bottom");
  map_info = get_ready();
  __noblock = [];
  if (map_info[1] != 2) {
    __noblock.push("top");
  }
  if (map_info[7] != 2) {
    __noblock.push("bottom");
  }
  if (map_info[3] != 2) {
    __noblock.push("left");
  }
  if (map_info[5] != 2) {
    __noblock.push("right");
  }
  map_info = move_player(__noblock[Math.floor(Math.random() * __noblock.length)]);
}
