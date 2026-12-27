module.exports = {
  content: ["./index.html", "./web/*.js"],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Poppins"', "sans-serif"],
        sans: ["Poppins", "sans-serif"],
        mono: ['"JetBrains Mono"', "monospace"],
      },
      colors: {
        paper: "#FFF7ED",
        surface: "#FFFFFF",
        ink: {
          DEFAULT: "#431407",
          secondary: "#7C4A37",
          muted: "#8F6B5B",
        },
        rule: {
          DEFAULT: "#F3DCC8",
          subtle: "#FBEBDD",
        },
        terracotta: {
          DEFAULT: "#C2410C",
          hover: "#9A3412",
          tint: "#FFEDD5",
          border: "#FDBA74",
        },
        emerald: {
          ink: "#15803D",
          tint: "#F0FDF4",
          border: "#BBF7D0",
        },
        ochre: {
          ink: "#B45309",
          tint: "#FFFBEB",
          border: "#FDE68A",
        },
        crimson: {
          ink: "#B91C1C",
          tint: "#FEF2F2",
          border: "#FECACA",
        },
      },
      boxShadow: {
        hairline: "0 1px 2px rgba(24, 20, 15, 0.04)",
        sheet: "0 8px 24px -4px rgba(24, 20, 15, 0.06), 0 1px 2px rgba(24, 20, 15, 0.04)",
      },
    },
  },
};
