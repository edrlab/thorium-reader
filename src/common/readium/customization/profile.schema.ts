
export const profileContentHashAlgorithm = "sha256-v1";

export const customizationManifestJsonSchemaMinimal = {
  "$schema": "http://json-schema.org/draft-07/schema#",
  "title": "Thorium Profile Manifest Json Schema (minimal)",
  "type": "object",
  "required": [
    "version",
    "created",
    "identifier",
    "title",
    "description",
    "theme",
  ],
  "dependencies": {
    "signature": ["contentHashAlgorithm", "contentHash"],
  },
  "properties": {
    "version": {
      "type": "integer",
    },
    "contentHashAlgorithm": {
      "const": profileContentHashAlgorithm,
    },
    "contentHash": {
      "type": "string",
    },
    "identifier": {
      "type": "string",
      "format": "uri",
    },
    "created": {
      "$ref": "#/definitions/timestamp",
    },
    "modified": {
      "$ref": "#/definitions/timestamp",
    },
    "title": {
      "oneOf": [
        {
          "type": "string",
        },
        {
          "type": "object",
          "additionalProperties": {
            "type": "string",
          },
        },
      ],
    },
    "description": {
      "oneOf": [
        {
          "type": "string",
        },
        {
          "type": "object",
          "additionalProperties": {
            "type": "string",
          },
        },
      ],
    },
    "theme": {
      "type": "object",
      "properties": {
        "color": {
          "type": "object",
          "properties": {
            "dark": {
              "$ref": "#/definitions/ICustomizationManifestThemeColor",
            },
            "light": {
              "$ref": "#/definitions/ICustomizationManifestThemeColor",
            },
          },
          "required": [
            "dark",
            "light",
          ],
        },
      },
      "required": [
        "color",
      ],
    },
    "links": {
      "type": "array",
      "items": {
        "type": "object",
      },
    },
    "publications": {
      "type": "array",
      "items": {
        "type": "object",
      },
    },
    "images": {
      "type": "array",
      "items": {
        "type": "object",
        "properties": {
          "width": { "type": "integer", "minimum": 1 },
          "height": { "type": "integer", "minimum": 1 },
        },
      },
    },
  },
  "definitions": {
    "timestamp": {
      "type": "string",
      "format": "date-time",
      // Require a complete offset and seconds that JavaScript Date can represent.
      "pattern": "^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:[0-5]\\d(?:\\.\\d+)?(?:Z|[+-]\\d{2}:\\d{2})$",
    },
    "ICustomizationManifestThemeColor": {
      "$schema": "http://json-schema.org/draft-07/schema#",
      "title": "Theme color",
      "type": "object",
      "properties": {
        "neutral": {
          "type": "string",
        },
        "primary": {
          "type": "string",
        },
        "secondary": {
          "type": "string",
        },
        "border": {
          "type": "string",
        },
        "background": {
          "type": "string",
        },
        "appName": {
          "type": "string",
        },
        "scrollbarThumb": {
          "type": "string",
        },
        "buttonsBorder": {
          "type": "string",
        },
      },
      "required": [
        "neutral",
        "primary",
        "secondary",
        "border",
        "background",
        "appName",
        "scrollbarThumb",
        "buttonsBorder",
      ],
    },
  },
};
