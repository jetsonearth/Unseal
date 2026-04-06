import test from "node:test";
import assert from "node:assert/strict";
import { extractTranscript } from "../src/index.js";

test("extracts Bilibili subtitles via player v2 API", async () => {
  const html =
    '<!doctype html><html><head><title>Unseal Demo_哔哩哔哩_bilibili</title>' +
    '<meta property="og:title" content="Unseal Demo_哔哩哔哩_bilibili">' +
    '<meta name="description" content="Bilibili episode description" />' +
    '<script>window.__INITIAL_STATE__={"videoData":{"title":"Unseal Demo","bvid":"BV1ab411c7mD","pages":[{"cid":998877,"page":1}],"subtitle":{"allow_submit":false,"list":[]}}};</script>' +
    '<script>window.__playinfo__={"data":{"subtitle":{"subtitles":[]}}};</script>' +
    "</head><body></body></html>";

  const fetchImpl = async (url) => {
    const target = typeof url === "string" ? url : url.toString();
    if (target.startsWith("https://www.bilibili.com/video/")) {
      return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    }
    if (target.startsWith("https://api.bilibili.com/x/player/v2")) {
      return Response.json({
        code: 0,
        data: {
          subtitle: {
            subtitles: [
              {
                lan: "zh-CN",
                lan_doc: "Chinese",
                subtitle_url: "//i0.hdslb.com/bfs/subtitle/test-unseal.json",
              },
            ],
          },
        },
      });
    }
    if (target === "https://i0.hdslb.com/bfs/subtitle/test-unseal.json") {
      return Response.json({
        body: [
          { from: 0, to: 1.5, content: "主持人：欢迎来到 unseal" },
          { from: 1.6, to: 3.5, content: "今天我们讲转录" },
        ],
      });
    }
    throw new Error(`Unexpected fetch target: ${target}`);
  };

  const result = await extractTranscript("https://www.bilibili.com/video/BV1ab411c7mD", {
    fetchImpl,
  });

  assert.equal(result.platform, "bilibili");
  assert.equal(result.title, "Unseal Demo");
  assert.equal(result.language, "zh-CN");
  assert.equal(result.diagnostics.strategy, "bilibili-player-v2");
  assert.equal(result.segments.length, 2);
  assert.equal(result.segments[0].speaker, "主持人");
  assert.equal(result.segments[0].text, "欢迎来到 unseal");
});

test("ignores empty Bilibili subtitle URLs", async () => {
  const html =
    '<!doctype html><html><head><title>Unseal Demo_哔哩哔哩_bilibili</title>' +
    '<script>window.__INITIAL_STATE__={"videoData":{"title":"Unseal Demo","bvid":"BV1ab411c7mD","pages":[{"cid":998877,"page":1}],"subtitle":{"allow_submit":false,"list":[{"lan":"zh-CN","lan_doc":"Chinese","subtitle_url":""}]}}};</script>' +
    '<script>window.__playinfo__={"data":{"subtitle":{"subtitles":[]}}};</script>' +
    "</head><body></body></html>";

  const fetchImpl = async (url) => {
    const target = typeof url === "string" ? url : url.toString();
    if (target.startsWith("https://www.bilibili.com/video/")) {
      return new Response(html, { status: 200, headers: { "content-type": "text/html" } });
    }
    if (target.startsWith("https://api.bilibili.com/x/player/v2")) {
      return Response.json({
        code: 0,
        data: {
          subtitle: {
            subtitles: [],
          },
        },
      });
    }
    throw new Error(`Unexpected fetch target: ${target}`);
  };

  await assert.rejects(
    () =>
      extractTranscript("https://www.bilibili.com/video/BV1ab411c7mD", {
        fetchImpl,
        transcribeMode: "never",
      }),
    /No Bilibili subtitles found/,
  );
});
