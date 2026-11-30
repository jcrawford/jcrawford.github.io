import React, { useEffect } from 'react';
import { graphql, HeadFC, Link, PageProps } from 'gatsby';
import { useArticleMetrics } from '../hooks/useArticleMetrics';
import Layout from '../components/Layout';
import SEO from '../components/SEO';
import OptimizedImage from '../components/OptimizedImage';
import StarRating from '../components/StarRating';
import DraftBanner from '../components/DraftBanner';
import FermentationProgress from '../components/FermentationProgress';
import GravityChart from '../components/GravityChart';
import Comments from '../components/Comments';
import ShareButtons from '../components/ShareButtons';
import ArticleMeta from '../components/ArticleMeta';
import RecipeIngredients from '../components/RecipeIngredients';
import RecipeSteps from '../components/RecipeSteps';
import { formatDate } from '../utils/dateUtils';
import { getTagPath } from '../utils/tagUtils';
import type { BrewData, RecipeStep } from '../types/article';
import { postProcessImages } from '../utils/postProcessImages';
import '../styles/brewing-recipe.css';

// Declare gtag for TypeScript
declare global {
  interface Window {
  gtag?: (
    command: 'event' | 'config' | 'set',
    targetId: string | object,
    config?: Record<string, unknown>
  ) => void;
  }
}

function daysBetween(start?: string, end?: string): number | null {
  if (!start || !end) return null;
  const ms = new Date(end).getTime() - new Date(start).getTime();
  if (isNaN(ms) || ms < 0) return null;
  return Math.round(ms / (1000 * 60 * 60 * 24));
}

function formatDuration(days: number): string {
  if (days < 7) return `${days} day${days !== 1 ? 's' : ''}`;
  const weeks = Math.round(days / 7 * 10) / 10;
  if (weeks < 4) return `${weeks} week${weeks !== 1 ? 's' : ''}`;
  const months = Math.round(weeks / 4.33 * 10) / 10;
  return `${months} month${months !== 1 ? 's' : ''}`;
}

// BrewData and RecipeStep imported from ../types/article

interface RecipeData {
  markdownRemark: {
    id: string;
    html: string;
    frontmatter: {
      slug: string;
      title: string;
      excerpt: string;
      featuredImage: string;
      tags: string[] | null;
      author: string;
      publishedAt: string;
      draft: boolean;
      type: string;
      rating?: number;
      brewData?: BrewData;
      ingredients?: string[];
      steps?: RecipeStep[];
    };
  };
}

interface BrewingRecipePageContext {
  readingTime: number;
}

const BrewingRecipeTemplate: React.FC<PageProps<RecipeData, BrewingRecipePageContext>> = ({ data, pageContext }) => {
  const recipe = data.markdownRemark;
  const { frontmatter, html } = recipe;
  const readingTime = pageContext.readingTime || 0;
  const shareUrl = `https://josephcrawford.com/brewing/${frontmatter.slug}`;
  const metricsPath = `/brewing/${frontmatter.slug}`;
  const { metrics, loading } = useArticleMetrics(metricsPath);

  const brewData = frontmatter.brewData;
  const ingredients = frontmatter.ingredients || [];
  const steps = frontmatter.steps || [];

  // Track page view in GA4 (production only)
  useEffect(() => {
    if (typeof window !== 'undefined' && window.gtag && window.location.hostname === 'josephcrawford.com') {
      window.gtag('event', 'page_view', {
        page_path: `/brewing/${frontmatter.slug}`,
        page_title: frontmatter.title,
      });
    }
  }, [frontmatter.slug, frontmatter.title]);

  const formatGravity = (g?: number | null) => g != null ? g.toFixed(3) : undefined;

  // Calculate fermentation time from primary + secondary (excluding conditioning)
  const primaryDays = daysBetween(brewData?.startDate, brewData?.primaryEndDate);
  const secondaryDays = daysBetween(brewData?.secondaryStartDate, brewData?.secondaryEndDate);
  const calculatedFermentationDays = (primaryDays || 0) + (secondaryDays || 0);
  const calculatedFermentationTime = calculatedFermentationDays > 0 
    ? formatDuration(calculatedFermentationDays)
    : brewData?.fermentationTime; // fallback to manual value if dates not available

  const brewDataItems: Array<{ label: string; value?: string | number }> = [
    { label: 'Original Gravity', value: formatGravity(brewData?.originalGravity) },
    { label: 'Final Gravity', value: formatGravity(brewData?.finalGravity) },

    { label: 'ABV', value: brewData?.abv ? `${brewData.abv}%` : undefined },
    { label: 'Batch Size', value: brewData?.batchSize },
    { label: 'Yeast', value: brewData?.yeast },
    { label: 'Fermentation Time', value: calculatedFermentationTime },
    { label: 'Secondary Fermentation', value: brewData?.secondaryTime && brewData.secondaryTime !== '0 days' ? brewData.secondaryTime : undefined },
    { label: 'Bottle Conditioning', value: brewData?.bottleAgingTime && brewData.bottleAgingTime !== '0 days' ? brewData.bottleAgingTime : undefined },
    { label: 'Start Date', value: brewData?.startDate ? formatDate(brewData.startDate) : undefined },
    { label: 'Secondary Start', value: brewData?.secondaryStartDate ? formatDate(brewData.secondaryStartDate) : undefined },
    { label: 'Bottling Date', value: brewData?.bottlingDate ? formatDate(brewData.bottlingDate) : undefined },
  ].filter(item => item.value !== undefined && item.value !== '' && item.value !== null);

  // Which stage the batch is in, from the brew dates: packaged beats secondary
  // beats primary. The gravity chart uses it to label the live reading — a
  // moving "current gravity" while it ferments, plain "specific gravity" once
  // it is racked to secondary.
  const gravityStage: 'primary' | 'secondary' | 'packaged' = brewData?.bottlingDate
    ? 'packaged'
    : brewData?.secondaryStartDate
      ? 'secondary'
      : 'primary';

  if (loading) {
    return (
      <Layout>
        <div className="hm-container">
          <main className="hm-primary-content">
            <div className="hm-article-loading" aria-busy="true" />
          </main>
        </div>
      </Layout>
    );
  }

  return (
    <Layout>
      {frontmatter.draft && <DraftBanner />}
      <article className="brewing-recipe">
        {/* Header */}
        <header className="brewing-recipe-header">
          {frontmatter.tags && frontmatter.tags.length > 0 && (
            <div className="hm-article-categories">
              {(frontmatter.tags || []).slice(0, 3).map((tag, index) => (
                <span key={index}>
                  <Link
                    to={`${getTagPath(tag)}/`}
                    className="hm-article-category"
                  >
                    {tag}
                  </Link>
                  {index < (frontmatter.tags || []).slice(0, 3).length - 1 && <span className="tag-separator">, </span>}
                </span>
              ))}
            </div>
          )}
          <h1>{frontmatter.title}</h1>
          <ArticleMeta
            publishedAt={frontmatter.publishedAt}
            viewCount={metrics.views}
            commentCount={metrics.comments}
            readingTime={readingTime}
            variant="recipe"
          />
          <ShareButtons
            title={frontmatter.title}
            url={shareUrl}
            variant="top"
            shareCounts={metrics.shares}
          />
          {frontmatter.rating && (
            <div className="recipe-rating">
              <StarRating rating={frontmatter.rating} size={20} showScore={true} color="#FFC107" />
            </div>
          )}
        </header>

        {frontmatter.featuredImage && (
          <div className="brewing-recipe-featured-image">
            <OptimizedImage
              src={frontmatter.featuredImage}
              alt={frontmatter.title}
              loading="eager"
              sizes="(max-width: 768px) 100vw, 850px"
            />
          </div>
        )}

        {/* Fermentation Progress Meter */}
        {frontmatter.brewData && (
          <FermentationProgress brewData={frontmatter.brewData} />
        )}

        {/* Brew Data Card */}
        {brewDataItems.length > 0 && (
          <section className="brew-data-card">
            <h2>Brewing Data</h2>
            <div className="brew-data-grid">
              {brewDataItems.map((item, index) => (
                <div key={index} className="brew-data-item">
                  <span className="brew-data-label">{item.label}</span>
                  <span className="brew-data-value">{item.value}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Live gravity chart — reads the Tilt-fed JSON at runtime */}
        {frontmatter.brewData && frontmatter.slug && (
          <GravityChart
            dataUrl={`/images/content/brewing/${frontmatter.slug}/gravity.json`}
            title="Gravity Activity"
            stage={gravityStage}
          />
        )}

        {/* Ingredients */}
        <RecipeIngredients ingredients={ingredients} />

        {/* Steps */}
        <RecipeSteps steps={steps} variant="recipe" />

        {/* Any additional markdown body content */}
        {html && (
          <div
            className="recipe-additional-content"
            dangerouslySetInnerHTML={{ __html: postProcessImages(html) }}
          />
        )}

        <div className="recipe-footer">
          <hr />

          {frontmatter.tags && frontmatter.tags.length > 0 && (
            <div className="hm-article-tags">
              <span className="hm-article-tags-label">Tags:</span>
              {frontmatter.tags.map((tag, index) => (
                <span key={index}>
                  <Link
                    to={`${getTagPath(tag)}/`}
                    className="hm-article-tag"
                  >
                    {tag}
                  </Link>
                  {index < (frontmatter.tags?.length ?? 0) - 1 && <span className="tag-separator">,</span>}
                </span>
              ))}
            </div>
          )}

          <hr />

          <ShareButtons
            title={frontmatter.title}
            url={shareUrl}
            shareCounts={metrics.shares}
          />

          <hr />

          <Comments slug={frontmatter.slug} title={frontmatter.title} />
        </div>
      </article>
    </Layout>
  );
};

export default BrewingRecipeTemplate;

export const Head: HeadFC<RecipeData> = ({ data }) => {
  const frontmatter = data.markdownRemark.frontmatter;
  
  return (
    <SEO
      title={frontmatter.title}
      description={frontmatter.excerpt}
      image={frontmatter.featuredImage}
      article={true}
      pathname={`/brewing/${frontmatter.slug}`}
      siteMetadata={{
        title: 'Joseph Crawford',
        description: 'Software engineering, AI tools, and homebrewing — written by Joseph Crawford, a developer building web applications and making mead in Vermont.',
        siteUrl: 'https://josephcrawford.com'
      }}
    />
  );
};

export const query = graphql`
  query BrewingRecipeQuery($slug: String!) {
    markdownRemark(
      frontmatter: { slug: { eq: $slug } }
      fileAbsolutePath: { regex: "/content/brewing/" }
    ) {
      id
      html
      frontmatter {
        slug
        title
        excerpt
        featuredImage
        tags
        author
        publishedAt
        draft
        type
        rating
        brewData {
          originalGravity
          finalGravity

          startDate
          primaryEndDate
          secondaryStartDate
          secondaryEndDate
          bottlingDate
          drinkingReadyDate
          abv
          batchSize
          yeast
          fermentationTime
          secondaryTime
          bulkConditioningTime
          bottleAgingTime
        }
        ingredients
        steps {
          title
          description
          image
          video
        }
      }
    }
  }
`;