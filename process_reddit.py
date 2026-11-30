import json
import sys

results = []
with open('reddit_raw.json', 'r') as f:
    content = f.read()
    # The raw file contains separate JSON responses concatenated.
    # We can split by the start of a new JSON object if we are careful, 
    # but since we know there were 4 calls, we can try to find the boundaries.
    # A safer way is to find the '{"data":' pattern.
    parts = content.split('{"data":')
    for part in parts[1:]: # skip first empty part
        full_json = '{"data":' + part
        try:
            data = json.loads(full_json)
            posts = data.get('data', [])
            for p in posts:
                if p.get('url') and 'reddit.com' not in p['url']:
                    results.append({
                        'score': p.get('score', 0),
                        'title': p.get('title'),
                        'url': p.get('url'),
                        'source': 'Reddit'
                    })
        except Exception as e:
            continue

# Sort by score
results.sort(key=lambda x: x['score'], reverse=True)
for r in results[:20]:
    print(f"{r['score']}\t{r['title']}\t{r['url']}\t{r['source']}")
