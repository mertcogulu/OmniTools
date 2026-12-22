"use client";

import { makeNameListTool } from "./NameListTool";

export { PasswordTool } from "./PasswordTool";
export { RandomNumberTool } from "./RandomNumberTool";
export const RandomNamePickerTool = makeNameListTool("picker");
export const RandomTeamGeneratorTool = makeNameListTool("teams");
export { CoinFlipTool, DiceRollerTool } from "./DiceCoinTools";
