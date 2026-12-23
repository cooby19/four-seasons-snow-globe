# 四季小屋｜3D 雪球

React Three Fiber 製作的互動 3D 雪球，同一棟小屋有春（櫻花）、夏（海灘）、秋（楓林）、冬（聖誕）四季場景。所有模型與貼圖都由程式產生，不需外部素材。

線上版：https://cooby19.github.io/four-seasons-snow-globe/ （推送到 `main` 會自動部署）

```bash
npm install
npm run dev        # 電腦開發
npm run dev:phone  # 手機測試（HTTPS，自簽憑證；動作感測器需要）
npm run build      # 輸出到 dist/，可部署到任何靜態網站
```

- 拖曳旋轉、滾輪或雙指縮放；方向鍵與 +/- 也可操作
- 左上角切換季節，也可用 `?season=spring|summer|autumn|winter` 指定（預設冬天）
- 點「搖晃雪球」或搖手機讓雪花、花瓣、落葉或泡泡飛揚（iPhone 需先點一次按鈕授權）
- 畫質會依實際幀率自動降低，也可在右上角或以 `?quality=high|medium|low` 指定

主要檔案：`src/scene/Glass.tsx`（折射）、`src/scene/Drift.tsx`（飄落物模擬）、`src/scene/seasons/`（各季場景）、`src/lib/season.ts`（各季天空、光線與文字）、`src/lib/quality.ts`（畫質等級）、`src/lib/layout.ts`（場景配置）
