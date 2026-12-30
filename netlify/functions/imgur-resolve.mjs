const ALLOWED_IMGUR_HOSTS = new Set([
  'imgur.com',
  'www.imgur.com',
  'i.imgur.com',
  'm.imgur.com',
]);

async function resolveImgurPreview(rawUrl) {
  try {
    const cleanUrl = String(rawUrl || '').trim();
    if (!cleanUrl) {
      return { success: false, error: 'Link kosong.' };
    }

    let parsed;
    try {
      parsed = new URL(cleanUrl);
    } catch {
      return { success: false, error: 'Format URL Imgur tidak valid.' };
    }

    if (
      (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
      !ALLOWED_IMGUR_HOSTS.has(parsed.hostname.toLowerCase())
    ) {
      return { success: false, error: 'Hanya link domain Imgur yang didukung.' };
    }

    if (parsed.hostname.toLowerCase() === 'i.imgur.com') {
      return { success: true, images: [cleanUrl.replace(/^http:/i, 'https:')] };
    }

    const images = [];
    const seen = new Set();
    const addImg = (u) => {
      const cleaned = String(u || '').trim();
      if (!cleaned) return;
      const normalized = cleaned.split('?')[0].trim().replace(/^http:/i, 'https:');
      if (!/^https?:\/\//i.test(normalized)) return;
      if (!seen.has(normalized)) {
        seen.add(normalized);
        images.push(normalized);
      }
    };

    const albumMatch = cleanUrl.match(/imgur\.com\/(?:a|gallery)\/([a-zA-Z0-9]+)/i);
    if (albumMatch && albumMatch[1]) {
      const albumId = albumMatch[1];
      const apiEndpoints = [
        `https://api.imgur.com/post/v1/albums/${albumId}?client_id=546c25a59c58ad7&include=media`,
        `https://imgur.com/ajaxalbums/getimages/${albumId}/hit.json?all=true`,
      ];

      for (const endpoint of apiEndpoints) {
        if (images.length > 0) break;
        try {
          const apiRes = await fetch(endpoint, {
            headers: { 'User-Agent': 'Mozilla/5.0' },
          });
          if (apiRes.ok) {
            const json = await apiRes.json();
            if (Array.isArray(json?.media)) {
              for (const m of json.media) {
                if (m?.url) addImg(m.url);
              }
            } else if (Array.isArray(json?.data?.image?.images)) {
              for (const im of json.data.image.images) {
                if (im?.hash && im?.ext) {
                  addImg(`https://i.imgur.com/${im.hash}${im.ext}`);
                }
              }
            }
          }
        } catch {
          // Try next endpoint
        }
      }
    }

    if (images.length === 0) {
      const htmlRes = await fetch(cleanUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
      });
      const html = await htmlRes.text();

      const regex = /"hash"\s*:\s*"([a-zA-Z0-9]{5,10})"[^}]*?"ext"\s*:\s*"(\.(?:jpg|jpeg|png|webp))"/gi;
      let match;
      while ((match = regex.exec(html)) !== null) {
        addImg(`https://i.imgur.com/${match[1]}${match[2]}`);
      }

      if (images.length === 0) {
        const ogMatch = html.match(
          /<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i
        );
        if (ogMatch && ogMatch[1]) addImg(ogMatch[1]);
      }
    }

    if (images.length === 0) {
      return {
        success: false,
        error: "Gambar tidak dapat diekstrak otomatis. Gunakan tombol 'Imgur'.",
      };
    }

    return { success: true, images };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    return { success: false, error: `Gagal memuat preview Imgur: ${message}` };
  }
}

export async function handler(event) {
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ success: false, error: 'Method not allowed.' }),
    };
  }

  let body = {};
  try {
    body = event.body ? JSON.parse(event.body) : {};
  } catch {
    return {
      statusCode: 400,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ success: false, error: 'Body JSON tidak valid.' }),
    };
  }

  const url = typeof body?.url === 'string' ? body.url : '';
  const result = await resolveImgurPreview(url);

  return {
    statusCode: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(result),
  };
}
