# birdnet-website
BirdNET website built with Eleventy.

## Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/birdnet-team/birdnet-website.git
   cd birdnet-website
   ```

2. Build and run the site locally:
   ```bash
   npm install
   npm run serve
   ```
3. Open your browser and navigate to `http://localhost:8080` to view the site.

## Browser demo

The demo page (`/demo/`) runs BirdNET+ V3.0, the BirdNET+ Geomodel and BirdBox
in the browser with [ONNX Runtime Web](https://onnxruntime.ai/), plus the
previous BirdNET V2.4 demo with TensorFlow.js. Nothing is uploaded.

`npm run build` and `npm run serve` first run `npm run fetch-models`
(`scripts/fetch-models.mjs`), which collects the models, checks their SHA-256
and writes them to `_models/` (gitignored), published as `/models/`:

| Model | Source |
|---|---|
| BirdNET+ V3.0 Global 12K, its labels and the BirdNET+ Taxonomy | `models-lfs/` ([Git LFS](https://git-lfs.com)), unchanged from the [Zenodo record](https://zenodo.org/records/24362980) |
| BirdNET+ Geomodel V4.0 Global 17K (INT8) | [v4.0 release](https://github.com/birdnet-team/geomodel/releases/tag/v4.0) of the geomodel |
| BirdBox Just-Bird | pinned commit of [BirdBox](https://github.com/birdnet-team/BirdBox) |

Install Git LFS before you clone (`git lfs install`), or run `git lfs pull`
afterwards. To update a model, replace the file in `models-lfs/` or change the
release or commit, and update the hashes in the script.

`scripts/dev/v3_parity.py` compares a CSV export of the V3.0 tab with the same
model run in Python.

## Project map data

Project entries live in `src/_data/projects.js`. Use decimal-degree coordinates and
fully qualified website/paper URLs. Local survey CSV exports must be removed after importing; they are never
published.

For an identified species photograph, set `Species Image Scientific Name` and run
`node scripts/update_project_images.js` to refresh the image URL, caption, author,
license, and source from the [BirdNET taxonomy service](https://birdnet.cornell.edu/taxonomy/docs).
Broad surveys can retain project photos or placeholders. Builds use the saved
metadata and do not contact the taxonomy API.

The Leaflet map uses OpenStreetMap standard tiles without an API token and loads
them only after map consent. Keep attribution visible and do not prefetch tiles.

## License

- **Source Code**: The source code for this project is licensed under the [MIT License](https://opensource.org/licenses/MIT).
- **Models**: The BirdNET V2.4 model is licensed under [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The BirdNET+ V3.0 audio model and the BirdNET+ Geomodel are licensed under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0) and come with an acceptable use policy. The BirdBox model weights are licensed under the [GNU Affero General Public License v3.0](https://www.gnu.org/licenses/agpl-3.0.html). The BirdNET+ Taxonomy data is licensed under CC BY-SA 4.0. The built site publishes each model's license files next to it under `/models/`, with a `MODIFICATIONS.txt` that says what the build changed; the demo tabs link to them.

Please ensure you review and adhere to the specific license terms provided with each model.

## Citation

Feel free to use BirdNET for your acoustic analyses and research. If you do, please cite as:

```bibtex
@article{kahl2021birdnet,
  title={BirdNET: A deep learning solution for avian diversity monitoring},
  author={Kahl, Stefan and Wood, Connor M and Eibl, Maximilian and Klinck, Holger},
  journal={Ecological Informatics},
  volume={61},
  pages={101236},
  year={2021},
  publisher={Elsevier}
}
```

## Funding

Our work in the Cornell K. Lisa Yang Center for Conservation Bioacoustics is made possible by the generosity of K. Lisa Yang to advance innovative conservation technologies to inspire and inform the conservation of wildlife and habitats.

The development of BirdNET is supported by the German Federal Ministry of Research, Technology and Space (FKZ 01|S22072), the German Federal Ministry for the Environment, Climate Action, Nature Conservation and Nuclear Safety (FKZ 67KI31040E), the German Federal Ministry of Economic Affairs and Energy (FKZ 16KN095550), the Deutsche Bundesstiftung Umwelt (project 39263/01) and the European Social Fund.

## Partners

BirdNET is a joint effort of partners from academia and industry.
Without these partnerships, this project would not have been possible.
Thank you!

![Our partners](https://tuc.cloud/index.php/s/KSdWfX5CnSRpRgQ/download/box_logos.png)
